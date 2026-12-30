import { describe, expect, it, vi } from 'vitest';
import { readyStore } from '@/editor/core/test-support';
import { createPersistence } from './persistence';
import { createWriter } from './writer';

type Store = ReturnType<typeof readyStore>['store'];
/** One answer of a save: resolves with `ok`, or rejects with an error that carries `fail`. */
type Step = { ok?: object; fail?: object; during?: () => void };

const reverse = (store: Store) => store.getState().dispatch({ type: 'reverseEdge', id: 'in' });
const editSheet = (store: Store) =>
  store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
const editContracts = (store: Store) =>
  store.getState().dispatch({
    type: 'setContractValue',
    edgeId: 'web',
    contractId: 'h1',
    path: ['title'],
    value: 'Edited',
  });

const undo = (store: Store) => store.getState().undo();

function setup(schema: Step[] = [], contracts: Step[] = []) {
  const { store } = readyStore();
  const log: string[] = [];
  const answer = (part: string, steps: Step[], untouched?: boolean) => {
    log.push(untouched ? `${part} untouched` : part);
    const step = steps.shift() ?? {};

    step.during?.();

    if (step.fail) {
      throw Object.assign(new Error(part), step.fail);
    }

    return step.ok;
  };

  const writer = createWriter({
    store,
    saveSchema: vi.fn(async () => answer('schema', schema)),
    saveContracts: vi.fn(async (_doc, untouched?: true) =>
      answer('contracts', contracts, untouched),
    ),
  });
  const cycle = async () => {
    log.length = 0;
    writer.start(() => {});

    return writer.inFlight!;
  };

  return { store, writer, log, cycle, state: () => store.getState() };
}

const LOST = { fail: { isSchemaLost: true } };

describe('contracts refused because the schema is gone (FR-2)', () => {
  it.each([
    ['a contracts edit', editContracts],
    ['a reversal', reverse],
  ])('%s: the schema, then the contracts, and the first refusal is no error', async (_n, edit) => {
    const s = setup([{ ok: { hasSchemaReturned: true } }], [LOST]);

    edit(s.store);
    await expect(s.cycle()).resolves.toBe(true);
    expect(s.log).toEqual(['contracts', 'schema', 'contracts']);
    expect(s.writer.hasUnsavedChanges).toBe(false);
    expect(s.writer.lastError).toBeNull();
    expect(s.state().hasHalfSavedLink).toBe(false);
  });

  it('one pass a cycle: refused again after the schema, it is an ordinary error (S-17)', async () => {
    const s = setup([{ ok: { hasSchemaReturned: true } }], [LOST, LOST]);

    reverse(s.store);
    await expect(s.cycle()).resolves.toBe(false);
    expect(s.log).toEqual(['contracts', 'schema', 'contracts']);
    expect(s.state()).toMatchObject({ hasUnsavedContracts: true, hasHalfSavedLink: false });
  });

  it('a refusal without the sign does not let the schema go first (FR-4)', async () => {
    const s = setup([], [{ fail: {} }]);

    reverse(s.store);
    await expect(s.cycle()).resolves.toBe(false);
    expect(s.log).toEqual(['contracts']);
  });

  it('the schema of the pass fails: its error alone, no contracts (FR-6)', async () => {
    const s = setup([LOST], [LOST]);

    editContracts(s.store);
    await expect(s.cycle()).resolves.toBe(false);
    expect(s.log).toEqual(['contracts', 'schema']);
    expect(s.writer.lastError?.message).toBe('schema');
  });
});

describe('the signs of a refused schema (the table of K-2), after a reversal', () => {
  // the contracts are on disk first (rows 1-2, 4-7), then the schema fails
  it.each([
    ['1 no sign: the half stands', {}, { half: true, contracts: false, schema: true }],
    [
      '2 written: stamped',
      { isSchemaWritten: true },
      { half: false, contracts: false, schema: true },
    ],
    [
      '5 written and lost: stamped, the contracts unsaved again',
      { isSchemaWritten: true, isSchemaLost: true },
      { half: false, contracts: true, schema: true },
    ],
    [
      '6 written, moved and lost: the marks stay',
      { isSchemaWritten: true, hasSchemaMoved: true, isSchemaLost: true },
      { half: true, contracts: false, schema: true },
    ],
    [
      '7 written and moved: the marks stay',
      { isSchemaWritten: true, hasSchemaMoved: true },
      { half: true, contracts: false, schema: true },
    ],
  ])('%s', async (_n, fail, expected) => {
    const s = setup([{ fail }]);

    reverse(s.store);
    await expect(s.cycle()).resolves.toBe(false);
    expect(s.log).toEqual(['contracts', 'schema']);
    expect(s.state()).toMatchObject({
      hasHalfSavedLink: expected.half,
      hasUnsavedContracts: expected.contracts,
      hasUnsavedSchema: expected.schema,
    });
  });

  it('3 lost, nothing written: the contracts of the cycle are not written, no half', async () => {
    const s = setup([LOST]);

    editSheet(s.store);
    editContracts(s.store);
    await expect(s.cycle()).resolves.toBe(false);
    expect(s.log).toEqual(['schema']);
    expect(s.state()).toMatchObject({ hasUnsavedContracts: true, hasHalfSavedLink: false });
  });

  it('4 written and lost, sheet only: the contracts wait, untouched, for the next cycle', async () => {
    const s = setup([
      { fail: { isSchemaWritten: true, isSchemaLost: true } },
      { ok: { hasSchemaReturned: true } },
    ]);

    editSheet(s.store);
    await expect(s.cycle()).resolves.toBe(false);
    expect(s.log).toEqual(['schema']);
    expect(s.state()).toMatchObject({ hasUnsavedContracts: true, hasHalfSavedLink: false });
    await expect(s.cycle()).resolves.toBe(true);
    expect(s.log).toEqual(['schema', 'contracts untouched']);
    expect(s.writer.hasUnsavedChanges).toBe(false);
  });

  it('8 the record came back and the contracts fail: unsaved, not a half (G-5)', async () => {
    const s = setup([{ ok: { hasSchemaReturned: true } }], [LOST, { fail: {} }]);

    reverse(s.store);
    await expect(s.cycle()).resolves.toBe(false);
    expect(s.state()).toMatchObject({
      hasUnsavedSchema: false,
      hasUnsavedContracts: true,
      hasHalfSavedLink: false,
    });
  });

  it('9 the contracts are written, the lost schema is not: unsaved, a half', async () => {
    const s = setup([LOST], [{ ok: { isSchemaLost: true } }]);

    reverse(s.store);
    await expect(s.cycle()).resolves.toBe(false);
    expect(s.log).toEqual(['contracts', 'schema']);
    expect(s.writer.hasUnsavedChanges).toBe(true);
    expect(s.state().hasHalfSavedLink).toBe(true);
  });
});

describe('contracts written beside a schema that has no record (G-26)', () => {
  it('the clean schema is written in the same cycle, then the contracts as untouched', async () => {
    const s = setup([{ ok: { hasSchemaReturned: true } }], [{ ok: { isSchemaLost: true } }]);

    editContracts(s.store);
    await expect(s.cycle()).resolves.toBe(true);
    expect(s.log).toEqual(['contracts', 'schema', 'contracts untouched']);
    expect(s.writer.hasUnsavedChanges).toBe(false);
  });

  it('its refusal leaves the window unsaved although both parts look clean', async () => {
    const s = setup([{ fail: {} }], [{ ok: { isSchemaLost: true } }]);

    editContracts(s.store);
    await expect(s.cycle()).resolves.toBe(false);
    expect(s.state().isDirty).toBe(false);
    expect(s.writer.hasUnsavedChanges).toBe(true);
  });
});

describe('untouched', () => {
  it('a sheet edit brings the clean contracts back; the next one does not write them', async () => {
    const s = setup([{ ok: { hasSchemaReturned: true } }]);

    editSheet(s.store);
    await s.cycle();
    expect(s.log).toEqual(['schema', 'contracts untouched']);
    s.store.getState().dispatch({ type: 'renameSchema', name: 'Again' });
    await s.cycle();
    expect(s.log).toEqual(['schema']);
  });

  it('contracts edited after a failure are not passed as untouched', async () => {
    const s = setup([{ ok: { hasSchemaReturned: true } }], [{ fail: {} }]);

    editSheet(s.store);
    await s.cycle();
    editContracts(s.store);
    await s.cycle();
    expect(s.log).toEqual(['contracts']);
  });
});

describe('the cycle of the contracts alone (`bringContracts`, G-41)', () => {
  /** A session over the store: each write of the contracts answers by the next step, or waits for `finish`. */
  function session(contracts: Step[] = [], autosave = false, parked = false, schema: Step[] = []) {
    const { store } = readyStore();
    const log: string[] = [];
    let finish: (fail?: object) => void = () => {};
    const persistence = createPersistence({
      store,
      saveSchema: async () => {
        log.push('schema');
        const step = schema.shift() ?? {};

        if (step.fail) {
          throw Object.assign(new Error('schema'), step.fail);
        }
      },
      saveContracts: (_doc, untouched) => {
        log.push(untouched ? 'contracts untouched' : 'contracts');
        const step = contracts.shift() ?? {};

        step.during?.();
        const answer = (fail: object | undefined) =>
          fail ? Promise.reject(Object.assign(new Error('contracts'), fail)) : Promise.resolve();

        if (!parked || log.length > 1) {
          return answer(step.fail).then(() => step.ok);
        }

        return new Promise((resolve) => {
          finish = (fail) => resolve(answer(fail));
        });
      },
      isAutosaveOn: () => autosave,
    });
    // the mark is set after one turn of the queue
    const started = async () => {
      while (log.length === 0) {
        await Promise.resolve();
      }
    };

    return { store, persistence, log, started, finish: (fail?: object) => finish(fail) };
  }

  it('autosave off and a hold: the contracts are written, the sheet is not', async () => {
    const s = session();

    editSheet(s.store);
    s.persistence.hold();
    await expect(s.persistence.bringContracts()).resolves.toBe(true);
    expect(s.log).toEqual(['contracts untouched']);
    expect(s.store.getState()).toMatchObject({
      hasUnsavedSchema: true,
      hasUnsavedContracts: false,
    });
  });

  it('the timer of an edit of the sheet is not reset by it', async () => {
    vi.useFakeTimers();
    const s = session([], true);

    editSheet(s.store);
    await vi.advanceTimersByTimeAsync(600);
    await s.persistence.bringContracts();
    await vi.advanceTimersByTimeAsync(400);
    expect(s.log).toEqual(['contracts untouched', 'schema']);
    s.persistence.dispose();
    vi.useRealTimers();
  });

  it('written beside a schema that is gone: the schema goes back at once', async () => {
    const s = session([{ ok: { isSchemaLost: true } }]);

    await expect(s.persistence.bringContracts()).resolves.toBe(true);
    expect(s.log).toEqual(['contracts untouched', 'schema']);
    expect(s.persistence.status).toBe('saved');
  });

  it('the same under unsaved edits of the sheet: the sheet waits, the answer is false', async () => {
    const s = session([{ ok: { isSchemaLost: true } }]);

    editSheet(s.store);
    await expect(s.persistence.bringContracts()).resolves.toBe(false);
    expect(s.log).toEqual(['contracts untouched']);
    expect(s.persistence.hasUnsavedChanges()).toBe(true);
  });

  it('refused under a hold: false, with the reason in the status', async () => {
    const s = session([{ fail: {} }]);

    s.persistence.hold();
    await expect(s.persistence.bringContracts()).resolves.toBe(false);
    expect(s.log).toEqual(['contracts untouched']);
    expect(s.persistence.status).toBe('error');
    expect(s.persistence.lastError?.message).toBe('contracts');
  });

  it('unsaved edits of the contracts wait for their save: no write', async () => {
    const s = session();

    editContracts(s.store);
    await expect(s.persistence.bringContracts()).resolves.toBe(true);
    expect(s.log).toEqual([]);
  });

  it('a way out waits for the running cycle', async () => {
    const s = session([], false, true);
    const bringing = s.persistence.bringContracts();

    await s.started();
    let left = false;
    const leaving = s.persistence.saveAll().then((ok) => {
      left = true;

      return ok;
    });

    expect(s.persistence.underWay()).not.toBeNull();
    expect(s.persistence.status).toBe('saving');
    await Promise.resolve();
    expect(left).toBe(false);
    s.finish();
    await expect(leaving).resolves.toBe(true);
    await bringing;
  });

  it.each(['save', 'close'] as const)(
    'refused while `%s` waits for it: the sheet is still written',
    async (way) => {
      const s = session([], true, true);
      const bringing = s.persistence.bringContracts();

      await s.started();
      editSheet(s.store);
      const waiting = s.persistence[way]();

      s.finish({});
      await Promise.all([waiting, bringing]);
      expect(s.log).toContain('schema');
      expect(s.store.getState().hasUnsavedSchema).toBe(false);
    },
  );

  it('the autosave that fired during a refused cycle still writes the sheet', async () => {
    vi.useFakeTimers();
    const s = session([], true, true);
    const bringing = s.persistence.bringContracts();

    await s.started();
    editSheet(s.store);
    await vi.advanceTimersByTimeAsync(1000);
    s.finish({});
    await expect(bringing).resolves.toBe(true);
    expect(s.log).toContain('schema');
    expect(s.persistence.status).toBe('saved');
    s.persistence.dispose();
    vi.useRealTimers();
  });

  it('a sheet edited while the refused contracts are repeated is not written unasked (K-9)', async () => {
    const s = session([{ fail: {} }, { during: () => editSheet(s.store) }]);

    await expect(s.persistence.bringContracts()).resolves.toBe(true);
    expect(s.log).toEqual(['contracts untouched', 'contracts untouched']);
    expect(s.store.getState()).toMatchObject({
      hasUnsavedSchema: true,
      hasUnsavedContracts: false,
    });
    expect(s.persistence.hasUnsavedChanges()).toBe(true);
  });

  it('the reason of a refused sheet outlives it, until the sheet is written (FR-6)', async () => {
    const s = session([], false, false, [{ fail: {} }]);

    editSheet(s.store);
    await s.persistence.save();
    expect(s.persistence.lastError?.message).toBe('schema');
    await expect(s.persistence.bringContracts()).resolves.toBe(true);
    expect(s.log).toEqual(['schema', 'contracts untouched']);
    expect(s.persistence.lastError?.message).toBe('schema');
    expect(s.persistence.status).toBe('error');
    await s.persistence.save();
    expect(s.persistence.lastError).toBeNull();
    expect(s.persistence.status).toBe('saved');
  });
});

describe('a loss found by the contracts is not undone with the edit (SSD-944)', () => {
  /** As `setup`, but the log says how each part was asked: `shouldWriteOnlyMissing`, `isUntouched`, `shouldKeep`. */
  function told(schema: Step[] = [], contracts: Step[] = []) {
    const { store } = readyStore();
    const log: string[] = [];
    const answer = (call: string, steps: Step[]) => {
      log.push(call);
      const step = steps.shift() ?? {};

      step.during?.();

      if (step.fail) {
        throw Object.assign(new Error(call.split(' ')[0]), step.fail);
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
      isAutosaveOn: () => false,
    });
    const save = async () => {
      log.length = 0;
      await persistence.save();

      return log;
    };

    return { store, persistence, save };
  }

  const RETURNED = { ok: { hasSchemaReturned: true } };
  const REFUSED = { fail: {} };

  it.each([
    ['a contracts edit', editContracts],
    ['a reversal', reverse],
  ])('%s undone while the contracts are written: X goes back whole', async (_n, edit) => {
    const steps: Step[] = [];
    const s = told([RETURNED], steps);

    steps.push({ ...LOST, during: () => undo(s.store) });
    edit(s.store);
    expect(await s.save()).toEqual(['contracts', 'schema onlyGone', 'contracts untouched']);
    expect(s.persistence.status).toBe('saved');
    expect(s.persistence.hasUnsavedChanges()).toBe(false);
  });

  it('refused return, undone while the contracts are written: unsaved until a write passes', async () => {
    const steps: Step[] = [];
    const s = told([REFUSED, RETURNED], steps);

    steps.push({ ...LOST, during: () => undo(s.store) });
    editContracts(s.store);
    expect(await s.save()).toEqual(['contracts', 'schema onlyGone']);
    expect(s.persistence.status).toBe('error');
    expect(s.persistence.hasUnsavedChanges()).toBe(true);
    expect(s.persistence.hasRefusedContracts).toBe(false);
    expect(await s.save()).toEqual(['schema onlyGone', 'contracts untouched']);
    expect(s.persistence.status).toBe('saved');
    expect(await s.save()).toEqual([]);
  });

  it.each([
    ['while the sheet is written', true],
    ['after the refusal (G-11)', false],
  ])('refused return, undone %s: the error stands, the repeat adds only', async (_n, during) => {
    const steps: Step[] = [];
    const s = told(steps, [LOST]);

    steps.push({ ...REFUSED, during: during ? () => undo(s.store) : undefined }, RETURNED);
    editContracts(s.store);
    expect(await s.save()).toEqual(['contracts', 'schema']);

    if (!during) {
      undo(s.store);
    }

    expect(s.persistence.status).toBe('error');
    expect(s.persistence.hasUnsavedChanges()).toBe(true);
    expect(await s.save()).toEqual(['schema onlyGone', 'contracts untouched']);
    expect(s.persistence.status).toBe('saved');
  });

  it('the sheet came back from outside: the repeat keeps it and its contracts (FR-5)', async () => {
    const steps: Step[] = [];
    const s = told([REFUSED, { ok: { isSheetKept: true } }], steps);

    steps.push({ ...LOST, during: () => undo(s.store) });
    editContracts(s.store);
    await s.save();
    expect(await s.save()).toEqual(['schema onlyGone', 'contracts keep']);
    expect(s.persistence.status).toBe('saved');
  });

  it('an edit of the contracts stands: the pass writes the sheet, a repeat only adds it (G-13)', async () => {
    const s = told([REFUSED, { ok: { isSheetKept: true } }], [LOST]);

    editContracts(s.store);
    expect(await s.save()).toEqual(['contracts', 'schema']);
    // the edited contracts are written by the usual rules, not as kept ones
    expect(await s.save()).toEqual(['schema onlyGone', 'contracts']);
    expect(s.persistence.status).toBe('saved');
  });

  it('an edit of the sheet stands: the repeat is an ordinary write', async () => {
    const s = told([REFUSED, RETURNED], [LOST]);

    editSheet(s.store);
    editContracts(s.store);
    await s.save();
    expect(await s.save()).toEqual(['schema', 'contracts']);
  });

  /** The sheet of the cycle is written, then the contracts are refused: no second pass, the sheet is owed. */
  it.each([
    ['undone', true, 'contracts untouched'],
    ['standing', false, 'contracts'],
  ])(
    'the sheet of the cycle is written, the edit of the contracts %s (S-12)',
    async (_n, off, then) => {
      const steps: Step[] = [];
      const s = told([{}, RETURNED], steps);

      steps.push({ ...LOST, during: off ? () => undo(s.store) : undefined });
      editSheet(s.store);
      editContracts(s.store);
      expect(await s.save()).toEqual(['schema', 'contracts']);
      expect(s.persistence.status).toBe('error');
      expect(s.persistence.hasUnsavedChanges()).toBe(true);
      expect(await s.save()).toEqual(['schema onlyGone', then]);
      expect(s.persistence.status).toBe('saved');
    },
  );

  it('refused again after the pass, then undone: the sheet is still owed', async () => {
    const steps: Step[] = [LOST];
    const s = told([RETURNED, RETURNED], steps);

    steps.push({ ...LOST, during: () => undo(s.store) });
    editContracts(s.store);
    expect(await s.save()).toEqual(['contracts', 'schema', 'contracts']);
    expect(s.persistence.status).toBe('error');
    // the record came back in the pass, so the store holds the contracts as edited whatever the undo
    expect(await s.save()).toEqual(['schema onlyGone', 'contracts']);
  });

  it('a write of the sheet that passed ends it: a later one of a clean sheet is ordinary', async () => {
    const s = told([RETURNED, RETURNED], [LOST, {}, { ok: { isSchemaLost: true } }]);

    editContracts(s.store);
    await s.save();
    undo(s.store);
    expect(await s.save()).toEqual(['contracts', 'schema', 'contracts untouched']);
  });

  it('a refusal without the sign, undone: nothing is owed (FR-4)', async () => {
    const steps: Step[] = [];
    const s = told([], steps);

    steps.push({ ...REFUSED, during: () => undo(s.store) });
    editContracts(s.store);
    expect(await s.save()).toEqual(['contracts']);
    expect(s.persistence.hasUnsavedChanges()).toBe(false);
    expect(s.persistence.status).toBe('saved');
  });

  it('a schema replaced while the contracts are written: nothing is owed by the new one', async () => {
    const steps: Step[] = [];
    const s = told([], steps);
    const { schema, replaceSchema } = s.store.getState();

    steps.push({ ...LOST, during: () => replaceSchema(schema) });
    editContracts(s.store);
    expect(await s.save()).not.toContain('schema onlyGone');
    expect(s.persistence.hasUnsavedChanges()).toBe(false);
  });
});
