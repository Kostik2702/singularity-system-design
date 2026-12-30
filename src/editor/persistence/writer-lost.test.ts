import { describe, expect, it, vi } from 'vitest';
import { readyStore } from '@/editor/core/test-support';
import { createPersistence } from './persistence';
import { createWriter } from './writer';
import { type FailureMarks, WriteFailure } from './fixtures-failure';

type Store = ReturnType<typeof readyStore>['store'];
/** One answer of a save: resolves with `ok`, or rejects with an error that carries `fail`. */
interface Step {
  ok?: object;
  fail?: FailureMarks;
  during?: () => void;
}

function reverse(store: Store) {
  return store.getState().dispatch({ type: 'reverseEdge', id: 'in' });
}

function editSheet(store: Store) {
  return store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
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

function undo(store: Store) {
  store.getState().undo();
}

function setup(schema: Step[] = [], contracts: Step[] = []) {
  const { store } = readyStore();
  const log: string[] = [];
  const answer = (part: string, steps: Step[], isUntouched?: boolean) => {
    log.push(isUntouched ? `${part} untouched` : part);
    const step = steps.shift() ?? {};

    step.during?.();

    if (step.fail) {
      throw new WriteFailure(part, step.fail);
    }

    return step.ok;
  };

  const writer = createWriter({
    store,
    saveSchema: vi.fn(async () => answer('schema', schema)),
    saveContracts: vi.fn(async (_doc, isUntouched?: true) =>
      answer('contracts', contracts, isUntouched),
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
  ])('%s: the schema, then the contracts, and the first refusal is no error', async (_, edit) => {
    const stage = setup([{ ok: { hasSchemaReturned: true } }], [LOST]);

    edit(stage.store);
    await expect(stage.cycle()).resolves.toBe(true);
    expect(stage.log).toEqual(['contracts', 'schema', 'contracts']);
    expect(stage.writer.hasUnsavedChanges).toBe(false);
    expect(stage.writer.lastError).toBeNull();
    expect(stage.state().hasHalfSavedLink).toBe(false);
  });

  it('one pass a cycle: refused again after the schema, it is an ordinary error (S-17)', async () => {
    const stage = setup([{ ok: { hasSchemaReturned: true } }], [LOST, LOST]);

    reverse(stage.store);
    await expect(stage.cycle()).resolves.toBe(false);
    expect(stage.log).toEqual(['contracts', 'schema', 'contracts']);
    expect(stage.state()).toMatchObject({ hasUnsavedContracts: true, hasHalfSavedLink: false });
  });

  it('a refusal without the sign does not let the schema go first (FR-4)', async () => {
    const stage = setup([], [{ fail: {} }]);

    reverse(stage.store);
    await expect(stage.cycle()).resolves.toBe(false);
    expect(stage.log).toEqual(['contracts']);
  });

  it('the schema of the pass fails: its error alone, no contracts (FR-6)', async () => {
    const stage = setup([LOST], [LOST]);

    editContracts(stage.store);
    await expect(stage.cycle()).resolves.toBe(false);
    expect(stage.log).toEqual(['contracts', 'schema']);
    expect(stage.writer.lastError?.message).toBe('schema');
  });
});

describe('the signs of a refused schema (the table of K-2), after a reversal', () => {
  // the contracts are on disk first, then the schema fails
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
  ])('%s', async (_, fail, expected) => {
    const stage = setup([{ fail }]);

    reverse(stage.store);
    await expect(stage.cycle()).resolves.toBe(false);
    expect(stage.log).toEqual(['contracts', 'schema']);
    expect(stage.state()).toMatchObject({
      hasHalfSavedLink: expected.half,
      hasUnsavedContracts: expected.contracts,
      hasUnsavedSchema: expected.schema,
    });
  });

  it('3 lost, nothing written: the contracts of the cycle are not written, no half', async () => {
    const stage = setup([LOST]);

    editSheet(stage.store);
    editContracts(stage.store);
    await expect(stage.cycle()).resolves.toBe(false);
    expect(stage.log).toEqual(['schema']);
    expect(stage.state()).toMatchObject({ hasUnsavedContracts: true, hasHalfSavedLink: false });
  });

  it('4 written and lost, sheet only: the contracts wait, untouched, for the next cycle', async () => {
    const stage = setup([
      { fail: { isSchemaWritten: true, isSchemaLost: true } },
      { ok: { hasSchemaReturned: true } },
    ]);

    editSheet(stage.store);
    await expect(stage.cycle()).resolves.toBe(false);
    expect(stage.log).toEqual(['schema']);
    expect(stage.state()).toMatchObject({ hasUnsavedContracts: true, hasHalfSavedLink: false });
    await expect(stage.cycle()).resolves.toBe(true);
    expect(stage.log).toEqual(['schema', 'contracts untouched']);
    expect(stage.writer.hasUnsavedChanges).toBe(false);
  });

  it('8 the record came back and the contracts fail: unsaved, not a half (G-5)', async () => {
    const stage = setup([{ ok: { hasSchemaReturned: true } }], [LOST, { fail: {} }]);

    reverse(stage.store);
    await expect(stage.cycle()).resolves.toBe(false);
    expect(stage.state()).toMatchObject({
      hasUnsavedSchema: false,
      hasUnsavedContracts: true,
      hasHalfSavedLink: false,
    });
  });

  it('9 the contracts are written, the lost schema is not: unsaved, a half', async () => {
    const stage = setup([LOST], [{ ok: { isSchemaLost: true } }]);

    reverse(stage.store);
    await expect(stage.cycle()).resolves.toBe(false);
    expect(stage.log).toEqual(['contracts', 'schema']);
    expect(stage.writer.hasUnsavedChanges).toBe(true);
    expect(stage.state().hasHalfSavedLink).toBe(true);
  });
});

describe('contracts written beside a schema that has no record (G-26)', () => {
  it('the clean schema is written in the same cycle, then the contracts as untouched', async () => {
    const stage = setup([{ ok: { hasSchemaReturned: true } }], [{ ok: { isSchemaLost: true } }]);

    editContracts(stage.store);
    await expect(stage.cycle()).resolves.toBe(true);
    expect(stage.log).toEqual(['contracts', 'schema', 'contracts untouched']);
    expect(stage.writer.hasUnsavedChanges).toBe(false);
  });

  it('its refusal leaves the window unsaved although both parts look clean', async () => {
    const stage = setup([{ fail: {} }], [{ ok: { isSchemaLost: true } }]);

    editContracts(stage.store);
    await expect(stage.cycle()).resolves.toBe(false);
    expect(stage.state().isDirty).toBe(false);
    expect(stage.writer.hasUnsavedChanges).toBe(true);
  });
});

describe('untouched', () => {
  it('a sheet edit brings the clean contracts back; the next one does not write them', async () => {
    const stage = setup([{ ok: { hasSchemaReturned: true } }]);

    editSheet(stage.store);
    await stage.cycle();
    expect(stage.log).toEqual(['schema', 'contracts untouched']);
    stage.store.getState().dispatch({ type: 'renameSchema', name: 'Again' });
    await stage.cycle();
    expect(stage.log).toEqual(['schema']);
  });

  it('contracts edited after a failure are not passed as untouched', async () => {
    const stage = setup([{ ok: { hasSchemaReturned: true } }], [{ fail: {} }]);

    editSheet(stage.store);
    await stage.cycle();
    editContracts(stage.store);
    await stage.cycle();
    expect(stage.log).toEqual(['contracts']);
  });
});

interface SessionOptions {
  contracts?: Step[];
  isAutosaveOn?: boolean;
  isParked?: boolean;
  schema?: Step[];
}

describe('the cycle of the contracts alone (`bringContracts`, G-41)', () => {
  /** A session over the store: each write of the contracts answers by the next step, or waits for `finish`. */
  function session({
    contracts = [],
    isAutosaveOn: autosave = false,
    isParked = false,
    schema = [],
  }: SessionOptions = {}) {
    const { store } = readyStore();
    const log: string[] = [];
    let finish: (fail?: object) => void = () => {};
    const persistence = createPersistence({
      store,
      saveSchema: async () => {
        log.push('schema');
        const step = schema.shift() ?? {};

        if (step.fail) {
          throw new WriteFailure('schema', step.fail);
        }
      },
      saveContracts: (_doc, isUntouched) => {
        log.push(isUntouched ? 'contracts untouched' : 'contracts');
        const step = contracts.shift() ?? {};

        step.during?.();
        const answer = (fail: object | undefined) =>
          fail ? Promise.reject(new WriteFailure('contracts', fail)) : Promise.resolve();

        if (!isParked || log.length > 1) {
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
    const stage = session();

    editSheet(stage.store);
    stage.persistence.hold();
    await expect(stage.persistence.bringContracts()).resolves.toBe(true);
    expect(stage.log).toEqual(['contracts untouched']);
    expect(stage.store.getState()).toMatchObject({
      hasUnsavedSchema: true,
      hasUnsavedContracts: false,
    });
  });

  it('the timer of an edit of the sheet is not reset by it', async () => {
    vi.useFakeTimers();
    const stage = session({ contracts: [], isAutosaveOn: true });

    editSheet(stage.store);
    await vi.advanceTimersByTimeAsync(600);
    await stage.persistence.bringContracts();
    await vi.advanceTimersByTimeAsync(400);
    expect(stage.log).toEqual(['contracts untouched', 'schema']);
    stage.persistence.dispose();
    vi.useRealTimers();
  });

  it('written beside a schema that is gone: the schema goes back at once', async () => {
    const stage = session({ contracts: [{ ok: { isSchemaLost: true } }] });

    await expect(stage.persistence.bringContracts()).resolves.toBe(true);
    expect(stage.log).toEqual(['contracts untouched', 'schema']);
    expect(stage.persistence.status).toBe('saved');
  });

  it('the same under unsaved edits of the sheet: the sheet waits, the answer is false', async () => {
    const stage = session({ contracts: [{ ok: { isSchemaLost: true } }] });

    editSheet(stage.store);
    await expect(stage.persistence.bringContracts()).resolves.toBe(false);
    expect(stage.log).toEqual(['contracts untouched']);
    expect(stage.persistence.hasUnsavedChanges()).toBe(true);
  });

  it('refused under a hold: false, with the reason in the status', async () => {
    const stage = session({ contracts: [{ fail: {} }] });

    stage.persistence.hold();
    await expect(stage.persistence.bringContracts()).resolves.toBe(false);
    expect(stage.log).toEqual(['contracts untouched']);
    expect(stage.persistence.status).toBe('error');
    expect(stage.persistence.lastError?.message).toBe('contracts');
  });

  it('unsaved edits of the contracts wait for their save: no write', async () => {
    const stage = session();

    editContracts(stage.store);
    await expect(stage.persistence.bringContracts()).resolves.toBe(true);
    expect(stage.log).toEqual([]);
  });

  it('a way out waits for the running cycle', async () => {
    const stage = session({ contracts: [], isAutosaveOn: false, isParked: true });
    const bringing = stage.persistence.bringContracts();

    await stage.started();
    let hasLeft = false;
    const leaving = stage.persistence.saveAll().then((ok) => {
      hasLeft = true;

      return ok;
    });

    expect(stage.persistence.underWay()).not.toBeNull();
    expect(stage.persistence.status).toBe('saving');
    await Promise.resolve();
    expect(hasLeft).toBe(false);
    stage.finish();
    await expect(leaving).resolves.toBe(true);
    await bringing;
  });

  it.each(['save', 'close'] as const)(
    'refused while `%s` waits for it: the sheet is still written',
    async (way) => {
      const stage = session({ contracts: [], isAutosaveOn: true, isParked: true });
      const bringing = stage.persistence.bringContracts();

      await stage.started();
      editSheet(stage.store);
      const waiting = stage.persistence[way]();

      stage.finish({});
      await Promise.all([waiting, bringing]);
      expect(stage.log).toContain('schema');
      expect(stage.store.getState().hasUnsavedSchema).toBe(false);
    },
  );

  it('the autosave that fired during a refused cycle still writes the sheet', async () => {
    vi.useFakeTimers();
    const stage = session({ contracts: [], isAutosaveOn: true, isParked: true });
    const bringing = stage.persistence.bringContracts();

    await stage.started();
    editSheet(stage.store);
    await vi.advanceTimersByTimeAsync(1000);
    stage.finish({});
    await expect(bringing).resolves.toBe(true);
    expect(stage.log).toContain('schema');
    expect(stage.persistence.status).toBe('saved');
    stage.persistence.dispose();
    vi.useRealTimers();
  });

  it('a sheet edited while the refused contracts are repeated is not written unasked (K-9)', async () => {
    const stage = session({ contracts: [{ fail: {} }, { during: () => editSheet(stage.store) }] });

    await expect(stage.persistence.bringContracts()).resolves.toBe(true);
    expect(stage.log).toEqual(['contracts untouched', 'contracts untouched']);
    expect(stage.store.getState()).toMatchObject({
      hasUnsavedSchema: true,
      hasUnsavedContracts: false,
    });
    expect(stage.persistence.hasUnsavedChanges()).toBe(true);
  });

  it('the reason of a refused sheet outlives it, until the sheet is written (FR-6)', async () => {
    const stage = session({
      contracts: [],
      isAutosaveOn: false,
      isParked: false,
      schema: [{ fail: {} }],
    });

    editSheet(stage.store);
    await stage.persistence.save();
    expect(stage.persistence.lastError?.message).toBe('schema');
    await expect(stage.persistence.bringContracts()).resolves.toBe(true);
    expect(stage.log).toEqual(['schema', 'contracts untouched']);
    expect(stage.persistence.lastError?.message).toBe('schema');
    expect(stage.persistence.status).toBe('error');
    await stage.persistence.save();
    expect(stage.persistence.lastError).toBeNull();
    expect(stage.persistence.status).toBe('saved');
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
        throw new WriteFailure(call.split(' ')[0], step.fail);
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
  ])('%s undone while the contracts are written: X goes back whole', async (_, edit) => {
    const steps: Step[] = [];
    const stage = told([RETURNED], steps);

    steps.push({ ...LOST, during: () => undo(stage.store) });
    edit(stage.store);
    expect(await stage.save()).toEqual(['contracts', 'schema onlyGone', 'contracts untouched']);
    expect(stage.persistence.status).toBe('saved');
    expect(stage.persistence.hasUnsavedChanges()).toBe(false);
  });

  it('refused return, undone while the contracts are written: unsaved until a write passes', async () => {
    const steps: Step[] = [];
    const stage = told([REFUSED, RETURNED], steps);

    steps.push({ ...LOST, during: () => undo(stage.store) });
    editContracts(stage.store);
    expect(await stage.save()).toEqual(['contracts', 'schema onlyGone']);
    expect(stage.persistence.status).toBe('error');
    expect(stage.persistence.hasUnsavedChanges()).toBe(true);
    expect(stage.persistence.hasRefusedContracts).toBe(false);
    expect(await stage.save()).toEqual(['schema onlyGone', 'contracts untouched']);
    expect(stage.persistence.status).toBe('saved');
    expect(await stage.save()).toEqual([]);
  });

  it.each([
    ['while the sheet is written', true],
    ['after the refusal (G-11)', false],
  ])('refused return, undone %s: the error stands, the repeat adds only', async (_, isDuring) => {
    const steps: Step[] = [];
    const stage = told(steps, [LOST]);

    steps.push({ ...REFUSED, during: isDuring ? () => undo(stage.store) : undefined }, RETURNED);
    editContracts(stage.store);
    expect(await stage.save()).toEqual(['contracts', 'schema']);

    if (!isDuring) {
      undo(stage.store);
    }

    expect(stage.persistence.status).toBe('error');
    expect(stage.persistence.hasUnsavedChanges()).toBe(true);
    expect(await stage.save()).toEqual(['schema onlyGone', 'contracts untouched']);
    expect(stage.persistence.status).toBe('saved');
  });

  it('the sheet came back from outside: the repeat keeps it and its contracts (FR-5)', async () => {
    const steps: Step[] = [];
    const stage = told([REFUSED, { ok: { isSheetKept: true } }], steps);

    steps.push({ ...LOST, during: () => undo(stage.store) });
    editContracts(stage.store);
    await stage.save();
    expect(await stage.save()).toEqual(['schema onlyGone', 'contracts keep']);
    expect(stage.persistence.status).toBe('saved');
  });

  it('an edit of the contracts stands: the pass writes the sheet, a repeat only adds it (G-13)', async () => {
    const stage = told([REFUSED, { ok: { isSheetKept: true } }], [LOST]);

    editContracts(stage.store);
    expect(await stage.save()).toEqual(['contracts', 'schema']);
    // the edited contracts are written by the usual rules, not as kept ones
    expect(await stage.save()).toEqual(['schema onlyGone', 'contracts']);
    expect(stage.persistence.status).toBe('saved');
  });

  it('an edit of the sheet stands: the repeat is an ordinary write', async () => {
    const stage = told([REFUSED, RETURNED], [LOST]);

    editSheet(stage.store);
    editContracts(stage.store);
    await stage.save();
    expect(await stage.save()).toEqual(['schema', 'contracts']);
  });

  /** The sheet of the cycle is written, then the contracts are refused: no second pass, the sheet is owed. */
  it.each([
    ['undone', true, 'contracts untouched'],
    ['standing', false, 'contracts'],
  ])(
    'the sheet of the cycle is written, the edit of the contracts %s (S-12)',
    async (_, isOff, then) => {
      const steps: Step[] = [];
      const stage = told([{}, RETURNED], steps);

      steps.push({ ...LOST, during: isOff ? () => undo(stage.store) : undefined });
      editSheet(stage.store);
      editContracts(stage.store);
      expect(await stage.save()).toEqual(['schema', 'contracts']);
      expect(stage.persistence.status).toBe('error');
      expect(stage.persistence.hasUnsavedChanges()).toBe(true);
      expect(await stage.save()).toEqual(['schema onlyGone', then]);
      expect(stage.persistence.status).toBe('saved');
    },
  );

  it('refused again after the pass, then undone: the sheet is still owed', async () => {
    const steps: Step[] = [LOST];
    const stage = told([RETURNED, RETURNED], steps);

    steps.push({ ...LOST, during: () => undo(stage.store) });
    editContracts(stage.store);
    expect(await stage.save()).toEqual(['contracts', 'schema', 'contracts']);
    expect(stage.persistence.status).toBe('error');
    // the record came back in the pass, so the store holds the contracts as edited whatever the undo
    expect(await stage.save()).toEqual(['schema onlyGone', 'contracts']);
  });

  it('a write of the sheet that passed ends it: a later one of a clean sheet is ordinary', async () => {
    const stage = told([RETURNED, RETURNED], [LOST, {}, { ok: { isSchemaLost: true } }]);

    editContracts(stage.store);
    await stage.save();
    undo(stage.store);
    expect(await stage.save()).toEqual(['contracts', 'schema', 'contracts untouched']);
  });

  it('a refusal without the sign, undone: nothing is owed (FR-4)', async () => {
    const steps: Step[] = [];
    const stage = told([], steps);

    steps.push({ ...REFUSED, during: () => undo(stage.store) });
    editContracts(stage.store);
    expect(await stage.save()).toEqual(['contracts']);
    expect(stage.persistence.hasUnsavedChanges()).toBe(false);
    expect(stage.persistence.status).toBe('saved');
  });

  it('a schema replaced while the contracts are written: nothing is owed by the new one', async () => {
    const steps: Step[] = [];
    const stage = told([], steps);
    const { schema, replaceSchema } = stage.store.getState();

    steps.push({ ...LOST, during: () => replaceSchema(schema) });
    editContracts(stage.store);
    expect(await stage.save()).not.toContain('schema onlyGone');
    expect(stage.persistence.hasUnsavedChanges()).toBe(false);
  });
});
