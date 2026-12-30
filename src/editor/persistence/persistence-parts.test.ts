import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocPart } from '@/common/types/editor/doc-part';
import type { PersistableState, PersistableStore } from '@/common/types/editor/persistable-store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { emptyContractsFile } from '@/model/contracts';
import { blankSchema } from '@/model/fixtures';
import { AUTOSAVE_DELAY_MS, createPersistence } from './persistence';
import { createWriter } from './writer';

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
    const prev = state;

    state = { ...state, ...patch };

    for (const listener of [...listeners]) {
      listener(state, prev);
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

/** Both save functions, finished by hand; `log` is the order of the calls, `maxActive` the overlap. */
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
    /** The oldest call not finished yet. */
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

function setup(autosave = true, phase: PersistableState['contracts']['kind'] = 'ready') {
  const store = partsStore(phase);
  const fn = saves();
  const flag = { autosave };
  const persistence = createPersistence({
    store: store.store,
    saveSchema: fn.saveSchema,
    saveContracts: fn.saveContracts,
    isAutosaveOn: () => flag.autosave,
  });

  return { ...store, fn, flag, p: persistence };
}

function tick(ms: number) {
  return vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('autosave writes only the dirty parts, the schema first', () => {
  it('a dirty schema only: saveSchema only', async () => {
    const { editSchema, fn, p } = setup();

    editSchema();
    await tick(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['schema']);
    fn.finish();
    await tick(0);
    expect(fn.saveContracts).not.toHaveBeenCalled();
    expect(p.status).toBe('saved');
  });

  it('dirty contracts only: saveContracts only, with the loaded document', async () => {
    const { editContracts, get, fn, p } = setup();

    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['contracts']);
    expect(fn.calls[0]!.arg).toBe((get().contracts as { doc: ContractsFile }).doc);
    fn.finish();
    await tick(0);
    expect(fn.saveSchema).not.toHaveBeenCalled();
    expect(p.status).toBe('saved');
  });

  it('both dirty: saveSchema, then saveContracts only after the schema write ended', async () => {
    const { editSchema, editContracts, fn, p } = setup();

    editSchema();
    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['schema']);
    await tick(5000);
    expect(fn.log).toEqual(['schema']);
    fn.finish();
    await tick(0);
    expect(fn.log).toEqual(['schema', 'contracts']);
    expect(p.status).toBe('saving');
    fn.finish();
    await tick(0);
    expect(fn.maxActive()).toBe(1);
    expect(p.status).toBe('saved');
    expect(fn.log).toEqual(['schema', 'contracts']);
  });

  it('contracts edited while the schema is written go in the same cycle', async () => {
    const { editSchema, editContracts, fn } = setup();

    editSchema();
    await tick(AUTOSAVE_DELAY_MS);
    editContracts();
    fn.finish();
    await tick(0);
    expect(fn.log).toEqual(['schema', 'contracts']);
    fn.finish();
    await tick(0);
    expect(fn.log).toEqual(['schema', 'contracts']);
  });

  it('an edit of either part restarts the quiet period', async () => {
    const { editSchema, editContracts, fn } = setup();

    editSchema();
    await tick(600);
    editContracts();
    await tick(AUTOSAVE_DELAY_MS - 1);
    expect(fn.log).toEqual([]);
    await tick(1);
    expect(fn.log).toEqual(['schema']);
  });

  it('a clean start writes nothing', async () => {
    const { fn, p } = setup();

    await tick(10_000);
    expect(fn.log).toEqual([]);
    expect(p.status).toBe('saved');
    expect(p.hasUnsavedChanges()).toBe(false);
  });
});

describe('a failed part does not stop the other (С-04, С-05)', () => {
  it('saveContracts fails after saveSchema: the schema is saved, the contracts stay dirty, the error is C', async () => {
    const { editSchema, editContracts, get, fn, p } = setup();

    editSchema();
    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    fn.finish();
    await tick(0);
    fn.fail('disk full: C');
    await tick(0);

    expect(get().hasUnsavedSchema).toBe(false);
    expect(get().hasUnsavedContracts).toBe(true);
    expect(p.status).toBe('error');
    expect(p.lastError?.message).toBe('disk full: C');
    expect(p.hasUnsavedChanges()).toBe(true);
    expect(p.hasSettledContracts()).toBe(false);

    // the next cycle writes the contracts only
    const pending = p.save();

    await tick(0);
    expect(fn.log).toEqual(['schema', 'contracts', 'contracts']);
    fn.finish();
    await pending;
    expect(p.status).toBe('saved');
    expect(p.lastError).toBeNull();
    expect(fn.saveSchema).toHaveBeenCalledTimes(1);
  });

  it('saveSchema fails: the contracts are written anyway, the error is S, the next cycle writes S only', async () => {
    const { editSchema, editContracts, get, fn, p } = setup();

    editSchema();
    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    fn.fail('disk full: S');
    await tick(0);
    expect(fn.log).toEqual(['schema', 'contracts']);
    fn.finish();
    await tick(0);

    expect(get().hasUnsavedSchema).toBe(true);
    expect(get().hasUnsavedContracts).toBe(false);
    expect(p.status).toBe('error');
    expect(p.lastError?.message).toBe('disk full: S');
    expect(p.hasSettledContracts()).toBe(true);

    const pending = p.save();

    await tick(0);
    expect(fn.log).toEqual(['schema', 'contracts', 'schema']);
    fn.finish();
    await pending;
    expect(p.status).toBe('saved');
    expect(p.lastError).toBeNull();
    expect(fn.saveContracts).toHaveBeenCalledTimes(1);
  });

  it('both fail: both stay dirty and the last failure is reported', async () => {
    const { editSchema, editContracts, fn, p } = setup();

    editSchema();
    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    fn.fail('S');
    await tick(0);
    fn.fail('C');
    await tick(0);
    expect(p.status).toBe('error');
    expect(p.lastError?.message).toBe('C');
    expect(p.hasUnsavedChanges()).toBe(true);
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
    await tick(AUTOSAVE_DELAY_MS);
    expect(persistence.status).toBe('error');
    expect(persistence.lastError?.message).toBe('sync C');
    expect(store.get().hasUnsavedContracts).toBe(true);
  });
});

describe('the part is saved by revision, not by reference (К-08)', () => {
  it('the schema reference changes during its write, the revision does not: saved, no new write', async () => {
    const { editSchema, sweepSchema, marked, get, fn, p } = setup();

    editSchema();
    await tick(AUTOSAVE_DELAY_MS);
    sweepSchema();
    fn.finish();
    await tick(0);
    expect(marked).toEqual(['schema']);
    expect(get().hasUnsavedSchema).toBe(false);
    expect(p.status).toBe('saved');
    expect(p.hasUnsavedChanges()).toBe(false);
    await tick(10 * AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['schema']);
  });

  it('the same for the contracts document', async () => {
    const { editContracts, sweepContracts, marked, fn, p } = setup();

    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    sweepContracts();
    fn.finish();
    await tick(0);
    expect(marked).toEqual(['contracts']);
    expect(p.status).toBe('saved');
    expect(p.hasSettledContracts()).toBe(true);
    await tick(10 * AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['contracts']);
  });

  it('a sweep of a clean part restarts the quiet period but writes nothing', async () => {
    const { sweepSchema, sweepContracts, fn, p } = setup();

    sweepSchema();
    sweepContracts();
    await tick(10 * AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual([]);
    expect(p.status).toBe('saved');
  });
});

describe('an edit during the write of a part (diskStale)', () => {
  it('schema: the part stays dirty and the next cycle starts', async () => {
    const { editSchema, get, fn, p } = setup();

    editSchema('first');
    await tick(AUTOSAVE_DELAY_MS);
    editSchema('second');
    fn.finish();
    await tick(0);
    expect(get().hasUnsavedSchema).toBe(true);
    expect(p.hasUnsavedChanges()).toBe(true);
    await tick(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['schema', 'schema']);
    expect((fn.calls[1]!.arg as SchemaFile).name).toBe('second');
    fn.finish();
    await tick(0);
    expect(p.status).toBe('saved');
  });

  it('contracts: the part stays dirty and the next cycle starts', async () => {
    const { editContracts, get, fn, p } = setup();

    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    editContracts();
    fn.finish();
    await tick(0);
    expect(get().hasUnsavedContracts).toBe(true);
    expect(p.hasSettledContracts()).toBe(false);
    await tick(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['contracts', 'contracts']);
    fn.finish();
    await tick(0);
    expect(p.status).toBe('saved');
    expect(p.hasSettledContracts()).toBe(true);
  });

  it('an undo to the state before the written one: the store looks clean, the disk is stale and is written', async () => {
    const { editContracts, set, fn, p } = setup();

    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    // the history position is back at the saved one: clean, with an older revision
    set({ hasUnsavedContracts: false, contractsRevision: 0 });
    fn.finish();
    await tick(0);
    expect(p.hasUnsavedChanges()).toBe(true);
    expect(p.hasSettledContracts()).toBe(false);
    await tick(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['contracts', 'contracts']);
  });

  it('the stale schema does not hide behind a successful write of the contracts', async () => {
    const { editSchema, editContracts, fn, p } = setup();

    editSchema();
    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    editSchema();
    fn.finish();
    await tick(0);
    fn.finish();
    await tick(0);
    expect(p.hasUnsavedChanges()).toBe(true);
    await tick(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['schema', 'contracts', 'schema']);
  });

  it('a replaced schema (epoch) during the write: the loaded one is not unsaved', async () => {
    const { editSchema, set, fn, p } = setup();

    editSchema();
    await tick(AUTOSAVE_DELAY_MS);
    set({
      schema: blankSchema({ name: 'loaded' }),
      hasUnsavedSchema: false,
      schemaRevision: 0,
      schemaEpoch: 1,
    });
    fn.finish();
    await tick(0);
    expect(p.hasUnsavedChanges()).toBe(false);
    expect(p.status).toBe('saved');
  });
});

describe('a document that is not ready is never written', () => {
  it.each(['unloaded', 'loading', 'blocked'] as const)(
    'phase %s with a dirty flag: no saveContracts from autosave, save, flush, saveAll, close',
    async (kind) => {
      const { set, fn, p } = setup(true, kind);

      set({ hasUnsavedContracts: true, contractsRevision: 1 });
      await tick(10 * AUTOSAVE_DELAY_MS);
      await p.save();
      await p.flush();
      expect(await p.saveAll()).toBe(true);
      expect((await p.close()).ok).toBe(true);
      expect(fn.saveContracts).not.toHaveBeenCalled();
      expect(fn.saveSchema).not.toHaveBeenCalled();
      expect(p.hasUnsavedChanges()).toBe(false);
      expect(p.hasSettledContracts()).toBe(true);
    },
  );

  it('the schema is still written when the contracts are not ready', async () => {
    const { editSchema, set, fn } = setup(true, 'loading');

    set({ hasUnsavedContracts: true });
    editSchema();
    await tick(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['schema']);
    fn.finish();
    await tick(0);
    expect(fn.log).toEqual(['schema']);
  });

  it('the phase leaves ready during the schema write: the contracts of the cycle are skipped', async () => {
    const { editSchema, editContracts, setPhase, fn, p } = setup();

    editSchema();
    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    setPhase('blocked');
    fn.finish();
    await tick(0);
    expect(fn.log).toEqual(['schema']);
    expect(p.status).toBe('saved');
  });

  it('the phase leaves ready during the contracts write: not marked saved, not stale', async () => {
    const { editContracts, setPhase, marked, fn, p } = setup();

    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    setPhase('unloaded');
    fn.finish();
    await tick(0);
    expect(marked).toEqual([]);
    expect(p.hasUnsavedChanges()).toBe(false);
    await tick(10 * AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['contracts']);
  });
});

describe('contractsSettled', () => {
  it('is true on a clean start, false while dirty, false while writing, true after a successful write', async () => {
    const { editContracts, fn, p } = setup();

    expect(p.hasSettledContracts()).toBe(true);
    editContracts();
    expect(p.hasSettledContracts()).toBe(false);
    await tick(AUTOSAVE_DELAY_MS);
    expect(p.status).toBe('saving');
    expect(p.hasSettledContracts()).toBe(false);
    fn.finish();
    await tick(0);
    expect(p.hasSettledContracts()).toBe(true);
  });

  it('stays false while the contracts are written even when the store looks clean (an undo to the saved state)', async () => {
    const { editContracts, set, fn, p } = setup();

    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    set({ hasUnsavedContracts: false, contractsRevision: 0 });
    expect(p.hasSettledContracts()).toBe(false);
    fn.finish();
    await tick(0);
    // the written document is not the one the store holds now: written again, settled after that
    expect(p.hasSettledContracts()).toBe(false);
    await tick(AUTOSAVE_DELAY_MS);
    fn.finish();
    await tick(0);
    expect(p.hasSettledContracts()).toBe(true);
  });

  it('a dirty schema does not unsettle the contracts', async () => {
    const { editSchema, p } = setup();

    editSchema();
    expect(p.hasSettledContracts()).toBe(true);
  });

  it('is false while the schema is written and the contracts wait for their turn', async () => {
    const { editSchema, editContracts, fn, p } = setup();

    editSchema();
    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['schema']);
    expect(p.hasSettledContracts()).toBe(false);
  });

  it('is false after a failed write of the contracts', async () => {
    const { editContracts, fn, p } = setup();

    editContracts();
    await tick(AUTOSAVE_DELAY_MS);
    fn.fail('x');
    await tick(0);
    expect(p.hasSettledContracts()).toBe(false);
  });
});

describe('save, flush, saveAll and close cover both parts', () => {
  it('save writes both parts with autosave off', async () => {
    const { editSchema, editContracts, fn, p } = setup(false);

    editSchema();
    editContracts();
    await tick(10 * AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual([]);
    expect(p.status).toBe('dirty');
    const pending = p.save();

    await tick(0);
    fn.finish();
    await tick(0);
    fn.finish();
    await pending;
    expect(fn.log).toEqual(['schema', 'contracts']);
    expect(p.status).toBe('saved');
  });

  it('save with only the contracts dirty writes only the contracts', async () => {
    const { editContracts, fn, p } = setup(false);

    editContracts();
    const pending = p.save();

    await tick(0);
    fn.finish();
    await pending;
    expect(fn.log).toEqual(['contracts']);
  });

  it('flush with autosave on waits for both parts', async () => {
    const { editSchema, editContracts, fn, p } = setup(true);

    editSchema();
    editContracts();
    let flushed = false;

    void p.flush().then(() => {
      flushed = true;
    });
    await tick(0);
    fn.finish();
    await tick(0);
    expect(flushed).toBe(false);
    fn.finish();
    await tick(0);
    expect(flushed).toBe(true);
    expect(fn.log).toEqual(['schema', 'contracts']);
  });

  it('flush with autosave off starts nothing', async () => {
    const { editSchema, editContracts, fn, p } = setup(false);

    editSchema();
    editContracts();
    await p.flush();
    expect(fn.log).toEqual([]);
  });

  it('saveAll writes both parts and reports whether nothing is left', async () => {
    const { editSchema, editContracts, fn, p } = setup(false);

    editSchema();
    editContracts();
    const pending = p.saveAll();

    await tick(0);
    fn.finish();
    await tick(0);
    fn.finish();
    await expect(pending).resolves.toBe(true);
    expect(fn.log).toEqual(['schema', 'contracts']);
  });

  it('saveAll is false when the contracts failed, and the schema was still written', async () => {
    const { editSchema, editContracts, fn, p } = setup(false);

    editSchema();
    editContracts();
    const pending = p.saveAll();

    await tick(0);
    fn.finish();
    await tick(0);
    fn.fail('C');
    await expect(pending).resolves.toBe(false);
    expect(p.lastError?.message).toBe('C');
  });

  it('close writes both parts and returns ok', async () => {
    const { editSchema, editContracts, fn, p } = setup(true);

    editSchema();
    editContracts();
    const closing = p.close();

    await tick(0);
    fn.finish();
    await tick(0);
    fn.finish();
    await expect(closing).resolves.toEqual({ ok: true });
    expect(fn.log).toEqual(['schema', 'contracts']);
  });

  it('close returns the error of the contracts, after the schema was written', async () => {
    const { editSchema, editContracts, fn, p } = setup(true);

    editSchema();
    editContracts();
    const closing = p.close();

    await tick(0);
    fn.finish();
    await tick(0);
    fn.fail('C failed');
    const result = await closing;

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.message).toBe('C failed');
    expect(fn.log).toEqual(['schema', 'contracts']);
  });

  it('close writes the contracts although the schema failed', async () => {
    const { editSchema, editContracts, fn, p } = setup(true);

    editSchema();
    editContracts();
    const closing = p.close();

    await tick(0);
    fn.fail('S failed');
    await tick(0);
    fn.finish();
    const result = await closing;

    expect(!result.ok && result.error.message).toBe('S failed');
    expect(fn.log).toEqual(['schema', 'contracts']);
  });

  it('after close nothing starts from a late edit of the contracts', async () => {
    const { editContracts, fn, p } = setup(true);

    await p.close();
    editContracts();
    await tick(10 * AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual([]);
  });
});

describe('writer cycle', () => {
  it('start with nothing unsaved still writes the schema (the caller insists), never the contracts', async () => {
    const store = partsStore();
    const fn = saves();
    const writer = createWriter({
      store: store.store,
      saveSchema: fn.saveSchema,
      saveContracts: fn.saveContracts,
    });

    writer.start(() => undefined);
    fn.finish();
    await writer.inFlight;
    expect(fn.log).toEqual(['schema']);
  });

  it('one afterWrite per cycle, with ok false when a part failed', async () => {
    const store = partsStore();
    const fn = saves();
    const afterWrite = vi.fn();
    const writer = createWriter({
      store: store.store,
      saveSchema: fn.saveSchema,
      saveContracts: fn.saveContracts,
    });

    store.editSchema();
    store.editContracts();
    writer.start(afterWrite);
    fn.finish();
    await tick(0);
    fn.fail('C');
    await expect(writer.inFlight).resolves.toBe(false);
    expect(afterWrite).toHaveBeenCalledTimes(1);
    expect(afterWrite).toHaveBeenCalledWith(false);
    expect(writer.hasUnsavedChanges).toBe(true);
  });

  it('forgetStale takes one part or both', async () => {
    const store = partsStore();
    const fn = saves();
    const writer = createWriter({
      store: store.store,
      saveSchema: fn.saveSchema,
      saveContracts: fn.saveContracts,
    });

    store.editSchema();
    store.editContracts();
    writer.start(() => undefined);
    store.editSchema();
    fn.finish();
    await tick(0);
    store.editContracts();
    fn.finish();
    await writer.inFlight;
    expect(writer.isDiskStale).toBe(true);
    writer.forgetStale('schema');
    expect(writer.isDiskStale).toBe(true);
    writer.forgetStale('contracts');
    expect(writer.isDiskStale).toBe(false);
  });
});

describe('which write the standing error speaks of (SSD-938)', () => {
  type Setup = ReturnType<typeof setup>;

  /** Saves and refuses every write the save asks for. */
  async function saveRefused({ p, fn }: Setup) {
    const saving = p.save();

    for (;;) {
      await tick(0);

      if (!fn.next()) {
        return saving;
      }

      fn.fail('no space');
    }
  }

  /** The contracts alone, as after the record of the schema came back; `during` runs while they are written. */
  async function alone({ p, fn }: Setup, ok: boolean, during?: () => void) {
    const bringing = p.bringContracts();

    await tick(0);
    expect(fn.next().part).toBe('contracts');
    during?.();

    if (ok) {
      fn.finish();
    } else {
      fn.fail('no space');
    }

    await tick(0);
    await bringing;
  }

  /** A reversal not saved yet, refused: the contracts went first, the sheet was not written. */
  async function reversalRefused() {
    const stage = setup(false);

    stage.set({ hasUnsavedLink: true });
    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    expect(stage.fn.log).toEqual(['contracts']);

    return stage;
  }

  const undoSchema = (stage: Setup) => stage.set({ hasUnsavedSchema: false });
  const undoContracts = (stage: Setup) => stage.set({ hasUnsavedContracts: false });

  it('a reversal whose contracts were refused: the contracts', async () => {
    const stage = await reversalRefused();

    expect(stage.p.hasRefusedContracts).toBe(true);
  });

  it('contracts unsaved although their edit is undone: the contracts', async () => {
    const stage = setup(false);

    stage.editContracts();
    await stage.p.bringContracts();
    undoContracts(stage);
    await saveRefused(stage);
    expect(stage.p.status).toBe('error');
    expect(stage.p.hasRefusedContracts).toBe(true);
  });

  it('nothing failed: not the contracts', () => {
    expect(setup().p.hasRefusedContracts).toBe(false);
  });

  it('the sheet refused, alone or with the contracts: the sheet, whatever is edited after', async () => {
    const stage = setup(false);

    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    expect(stage.p.hasRefusedContracts).toBe(false);
    undoSchema(stage);
    expect(stage.p.hasRefusedContracts).toBe(false);
  });

  it('the sheet refused without an edit of it: the sheet', async () => {
    const store = partsStore();
    const fn = saves();
    const persistence = createPersistence({
      store: store.store,
      saveSchema: fn.saveSchema,
      saveContracts: fn.saveContracts,
      isAutosaveOn: () => false,
      isGone: () => true,
    });

    await saveRefused({ ...store, fn, flag: { autosave: false }, p: persistence });
    expect(fn.log).toEqual(['schema']);
    expect(persistence.status).toBe('error');
    expect(persistence.hasRefusedContracts).toBe(false);
  });

  it('a sheet edited after the contracts were refused: still the contracts', async () => {
    const stage = setup(false);

    stage.editContracts();
    await saveRefused(stage);
    stage.editSchema();
    expect(stage.p.hasRefusedContracts).toBe(true);
  });

  it('the sheet refused and still unsaved, then the contracts alone refused: the sheet', async () => {
    const stage = setup(false);

    stage.editSchema();
    await saveRefused(stage);
    await alone(stage, false);
    expect(stage.p.status).toBe('error');
    expect(stage.p.hasRefusedContracts).toBe(false);
  });

  it('both refused, the sheet edit undone, the contracts refused again: the contracts', async () => {
    const stage = setup(false);

    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    undoSchema(stage);
    await saveRefused(stage);
    expect(stage.p.hasRefusedContracts).toBe(true);
  });

  it('the bar left with the undone sheet edit: a later refusal of the contracts is theirs', async () => {
    const stage = setup(false);

    stage.editSchema();
    await saveRefused(stage);
    undoSchema(stage);
    expect(stage.p.lastError).toBeNull();
    stage.editSchema();
    await alone(stage, false);
    expect(stage.p.hasRefusedContracts).toBe(true);
  });

  it('an edit of the sheet during the write does not revive its earlier refusal', async () => {
    const stage = setup(false);

    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    undoSchema(stage);
    undoContracts(stage);
    stage.editContracts();
    const saving = stage.p.save();

    await tick(0);
    stage.editSchema();
    stage.fn.fail('no space');
    await saving;
    expect(stage.p.hasRefusedContracts).toBe(true);
  });

  it('a retry that passes ends it; the next refusal is judged anew', async () => {
    const stage = setup(false);

    stage.editContracts();
    await saveRefused(stage);
    const saving = stage.p.save();

    await tick(0);
    stage.fn.finish();
    await saving;
    expect(stage.p.lastError).toBeNull();
    expect(stage.p.hasRefusedContracts).toBe(false);
    stage.editSchema();
    await saveRefused(stage);
    expect(stage.p.hasRefusedContracts).toBe(false);
  });

  it('the contracts alone written: their refusal is gone although the sheet is unsaved', async () => {
    const stage = await reversalRefused();

    undoContracts(stage);
    await alone(stage, true);
    expect(stage.p.lastError).toBeNull();
    expect(stage.p.status).toBe('dirty');
  });

  it('the contracts alone written: the refusal of the unsaved sheet stays', async () => {
    const stage = setup(false);

    stage.editSchema();
    await saveRefused(stage);
    await alone(stage, true);
    expect(stage.p.status).toBe('error');
    expect(stage.p.lastError?.message).toBe('no space');
    expect(stage.p.hasRefusedContracts).toBe(false);
  });

  // SSD-943: what the leave and close windows and the bar say, as one value
  const elsewhere = () => Object.assign(new Error('other project'), { isForeignProject: true });

  /** Saves and refuses the sheet with the first error, the contracts with the second. */
  async function bothRefused({ p, fn }: Setup, sheet: string | Error, contracts: string | Error) {
    const saving = p.save();

    await tick(0);
    fn.fail(sheet);
    await tick(0);
    fn.fail(contracts);
    await saving;
  }

  const said = ({ p }: Setup) => [p.failure?.error.message, p.failure?.isContractsOnly];

  it('both refused: the error of the sheet, the same object until it changes', async () => {
    const stage = setup(false);

    expect(stage.p.failure).toBeNull();
    stage.editSchema();
    stage.editContracts();
    await bothRefused(stage, 'sheet', 'contracts');
    expect(stage.p.lastError?.message).toBe('contracts');
    expect(said(stage)).toEqual(['sheet', false]);
    expect(stage.p.failure).toBe(stage.p.failure);
  });

  it('the contracts alone refused: theirs', async () => {
    const stage = setup(false);

    stage.editContracts();
    await saveRefused(stage);
    expect(said(stage)).toEqual(['no space', true]);
    expect(stage.p.failure?.error).toBe(stage.p.lastError);
  });

  it('the sheet refused and still unsaved: its error after the contracts alone, refused or written', async () => {
    const stage = setup(false);

    stage.editSchema();
    const saving = stage.p.save();

    await tick(0);
    stage.fn.fail('sheet');
    await saving;
    await alone(stage, false);
    expect(said(stage)).toEqual(['sheet', false]);
    await alone(stage, true);
    expect(said(stage)).toEqual(['sheet', false]);
  });

  it('another project is told only while the last refusal says so', async () => {
    const stage = setup(false);

    stage.editSchema();
    stage.editContracts();
    await bothRefused(stage, 'sheet', elsewhere());
    expect(said(stage)).toEqual(['other project', false]);
    await bothRefused(stage, elsewhere(), 'contracts');
    expect(said(stage)).toEqual(['contracts', false]);
  });

  it('a retry that passes: nothing to say', async () => {
    const stage = setup(false);

    stage.editSchema();
    await saveRefused(stage);
    const saving = stage.p.save();

    await tick(0);
    stage.fn.finish();
    await saving;
    expect(stage.p.failure).toBeNull();
  });
});
