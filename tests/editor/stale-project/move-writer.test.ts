// @vitest-environment node
// The table of cases at the level of the writer, and the most dangerous places of it. The saves are scripted; the
// store, the history and the persistence are the real ones.
import { describe, expect, it } from 'vitest';
import '@/editor/core/contract-commands';
import { createEditorStore } from '@/editor';
import { createPersistence } from '@/editor/persistence';
import { SCHEMA_X, contractsOf, schemaOf } from '@tests/storage/stale-project/support';

interface Answer {
  ok?: object;
  fail?: object;
  during?: () => void;
}

/** The refusal of a scripted write: it carries only the marks the row gives it. */
class ScriptedFailure extends Error {
  declare isSchemaLost?: boolean;
  declare isSchemaWritten?: boolean;
  declare hasSchemaMoved?: boolean;
  declare hasWrittenContracts?: boolean;

  constructor(message: string, marks: object) {
    super(message);
    Object.assign(this, marks);
  }
}

const LOST = { isSchemaLost: true };
const WRITTEN = { isSchemaWritten: true };
const MOVED = { hasSchemaMoved: true };
const RETURNED = { ok: { hasSchemaReturned: true } };

function setup(schema: Answer[], contracts: Answer[]) {
  const base = schemaOf(SCHEMA_X.id, SCHEMA_X.name) as unknown as { edges: object[] };
  const store = createEditorStore({
    ...base,
    edges: base.edges.map((edge) => ({ ...edge, contractCount: 1 })),
  } as never);
  const doc = contractsOf(SCHEMA_X.id) as unknown as { edges: { e_1: object[] } };

  doc.edges.e_1 = doc.edges.e_1.map((contract) => ({ ...contract, responsibility: { from: 'A' } }));
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, { kind: 'doc', doc: doc as never });
  expect(store.getState().contracts.kind).toBe('ready');
  const log: string[] = [];
  const answer = (name: string, all: Answer[], part = name) => {
    log.push(name);
    const next = all.shift() ?? {};

    next.during?.();

    if (next.fail) {
      throw new ScriptedFailure(part, next.fail);
    }

    return next.ok;
  };

  const persistence = createPersistence({
    store,
    isAutosaveOn: () => false,
    // A write that puts the sheet only where there is none is told from the ordinary one
    saveSchema: async (_schema, isOnlyGone?: true) =>
      answer(isOnlyGone ? 'schema, only if gone' : 'schema', schema, 'schema'),
    saveContracts: async (_doc, isUntouched?: true) =>
      answer(isUntouched ? 'contracts, untouched' : 'contracts', contracts),
  });
  const dispatch = (command: unknown) =>
    expect(store.getState().dispatch(command as never)).toMatchObject({ ok: true });

  return {
    store,
    persistence,
    log,
    reverse: () => dispatch({ type: 'reverseEdge', id: 'e_1' }),
    move: (x = 40) => dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x, y: 7 }] }),
    retitle: () =>
      dispatch({
        type: 'setContractValue',
        edgeId: 'e_1',
        contractId: 'c_1',
        path: ['title'],
        value: 'work',
      }),
    save: async () => {
      log.length = 0;
      await persistence.save();

      return [...log];
    },
    seen: () => ({
      status: persistence.status,
      reason: persistence.lastError?.message ?? null,
      hasContracts: !persistence.hasSettledContracts(),
      isHalf: store.getState().hasHalfSavedLink,
    }),
  };
}

interface Row {
  row: string;
  schema: Answer[];
  contracts: Answer[];
  writes: string[];
  /** What is told after the save; `contracts`: they are unsaved; `half`: "Don't save" is closed. */
  then: { reason: string; hasContracts: boolean; isHalf: boolean };
  /** The next save, when nothing refuses: X that was gone answers that its record came back. */
  next: string[];
}

const ROWS: Row[] = [
  {
    row: 'X is in the project, x.json is not written',
    schema: [{ fail: {} }],
    contracts: [{}],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', hasContracts: false, isHalf: true },
    next: ['schema'],
  },
  {
    row: 'both files are written, the stamp is not',
    schema: [{ fail: WRITTEN }],
    contracts: [{}],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', hasContracts: false, isHalf: false },
    next: ['schema'],
  },
  {
    row: 'X is gone, no file is written',
    schema: [{ fail: LOST }],
    contracts: [{ fail: LOST }],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', hasContracts: true, isHalf: false },
    next: ['contracts', 'schema'],
  },
  {
    row: 'X is gone, x.json is written, project.json is not, no contracts beside it',
    schema: [{ fail: { ...WRITTEN, ...LOST } }, RETURNED],
    contracts: [{ fail: LOST }],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', hasContracts: true, isHalf: false },
    next: ['schema', 'contracts'],
  },
  {
    row: 'the same, the contracts were written before',
    schema: [{ fail: { ...WRITTEN, ...LOST } }, RETURNED],
    contracts: [{ ok: LOST }],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', hasContracts: true, isHalf: false },
    next: ['schema', 'contracts, untouched'],
  },
  {
    row: 'x.json was written and went, the repeat wrote nothing',
    schema: [{ fail: { ...WRITTEN, ...MOVED, ...LOST } }, RETURNED],
    contracts: [{ ok: LOST }],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', hasContracts: false, isHalf: true },
    next: ['schema', 'contracts, untouched'],
  },
  {
    row: 'project.json names another file, the repeat is refused',
    schema: [{ fail: { ...WRITTEN, ...MOVED } }],
    contracts: [{}],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', hasContracts: false, isHalf: true },
    next: ['schema'],
  },
  {
    row: 'X came back, the contracts are refused',
    schema: [RETURNED],
    contracts: [{ fail: LOST }, { fail: {} }],
    writes: ['contracts', 'schema', 'contracts'],
    then: { reason: 'contracts', hasContracts: true, isHalf: false },
    next: ['contracts'],
  },
  {
    row: 'X is gone, its contracts are written, x.json is refused',
    schema: [{ fail: LOST }, RETURNED],
    contracts: [{ ok: LOST }],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', hasContracts: false, isHalf: true },
    next: ['schema', 'contracts, untouched'],
  },
];

describe('a reversal, and what the answers of the storage make of it', () => {
  it.each(ROWS.map((row) => [row.row, row] as const))(
    '%s',
    async (_row, { schema, contracts, writes, then, next }) => {
      const stage = setup(schema, contracts);

      stage.reverse();
      expect(await stage.save()).toEqual(writes);
      expect(stage.seen()).toEqual({ status: 'error', ...then });
      expect(await stage.save()).toEqual(next);
      expect(stage.seen()).toEqual({
        status: 'saved',
        reason: null,
        hasContracts: false,
        isHalf: false,
      });
      expect(await stage.save()).toEqual([]);
    },
  );

  it('6 beside 4: `schemaMoved` is stronger than `schemaLost`, the contracts are not asked for', async () => {
    const stage = setup([{ fail: { ...WRITTEN, ...MOVED, ...LOST } }], []);

    stage.move();
    expect(await stage.save()).toEqual(['schema']);
    expect(stage.seen()).toEqual({
      status: 'error',
      reason: 'schema',
      hasContracts: false,
      isHalf: false,
    });
  });
});

describe('the order of the writes and the marks they leave', () => {
  it('a field alone, the contracts are written, x.json is refused: never "saved", not for a moment', async () => {
    const stage = setup([{ fail: LOST }], [{ ok: LOST }]);

    stage.retitle();
    const quiet: boolean[] = [];

    stage.store.subscribe(() => quiet.push(stage.persistence.hasUnsavedChanges()));
    expect(await stage.save()).toEqual(['contracts', 'schema']);
    // The listeners of the store hear that the contracts are saved, and the schema is unsaved by then
    expect(quiet.length).toBeGreaterThan(0);
    expect(quiet).not.toContain(false);
    expect(stage.seen()).toEqual({
      status: 'error',
      reason: 'schema',
      hasContracts: false,
      isHalf: false,
    });
    expect(stage.persistence.hasUnsavedChanges()).toBe(true);
    expect(await stage.save()).toEqual(['schema']);
    expect(stage.seen().status).toBe('saved');
  });

  it('the contracts nobody changed are "untouched" from the refusal of project.json to the write that passes', async () => {
    const stage = setup(
      [{ fail: { ...WRITTEN, ...LOST } }, RETURNED],
      [{ fail: {} }, { fail: {} }],
    );

    stage.move();
    expect(await stage.save()).toEqual(['schema']);
    expect(await stage.save()).toEqual(['schema', 'contracts, untouched']);
    expect(await stage.save()).toEqual(['contracts, untouched']);
    expect(await stage.save()).toEqual(['contracts, untouched']);
    stage.retitle();
    expect(await stage.save()).toEqual(['contracts']);
  });

  it('contracts edited before X came back are not "untouched"', async () => {
    const stage = setup([RETURNED], []);

    stage.move();
    stage.retitle();
    expect(await stage.save()).toEqual(['schema', 'contracts']);
  });

  it('the reversal is undone while x.json is written: the marks are of what was written', async () => {
    const act = { during: () => {} };
    const stage = setup(
      [{ fail: { ...WRITTEN, ...LOST }, during: () => act.during() }],
      [{ fail: LOST }],
    );

    act.during = () => stage.store.getState().undo();
    stage.reverse();
    await stage.save();
    // On the disk: the turned schema alone, so no half; in the window: neither, and both are to be written
    expect(stage.seen()).toEqual({
      status: 'error',
      reason: 'schema',
      hasContracts: true,
      isHalf: false,
    });
    expect(stage.store.getState().hasUnsavedLink).toBe(true);
    expect(stage.persistence.hasUnsavedChanges()).toBe(true);
  });

  it('the same when X came back and the contracts are refused', async () => {
    const act = { during: () => {} };
    const stage = setup(
      [{ ...RETURNED, during: () => act.during() }],
      [{ fail: LOST }, { fail: {} }],
    );

    act.during = () => stage.store.getState().undo();
    stage.reverse();
    await stage.save();
    expect(stage.seen()).toMatchObject({ status: 'error', hasContracts: true, isHalf: false });
  });

  it('one pass a cycle, whoever began it', async () => {
    const stage = setup([RETURNED], [{ fail: LOST }, { fail: LOST }]);

    stage.retitle();
    expect(await stage.save()).toEqual(['contracts', 'schema', 'contracts']);
    expect(stage.seen()).toMatchObject({ status: 'error', hasContracts: true });
  });

  it('one pass a cycle also when the schema of it is written already', async () => {
    const stage = setup([RETURNED, RETURNED], [{ fail: LOST }]);

    stage.move();
    stage.retitle();
    expect(await stage.save()).toEqual(['schema', 'contracts']);
    expect(stage.seen()).toMatchObject({ status: 'error', hasContracts: true, isHalf: false });
    // The sheet nobody edited since is looked for first, and never written over another one
    expect(await stage.save()).toEqual(['schema, only if gone', 'contracts']);
    expect(stage.seen()).toMatchObject({ status: 'saved', hasContracts: false });
  });

  it('a refusal without the sign keeps the order: the schema of a reversal waits', async () => {
    const stage = setup([], [{ fail: {} }, { fail: { hasWrittenContracts: true } }]);

    stage.reverse();
    expect(await stage.save()).toEqual(['contracts']);
    expect(await stage.save()).toEqual(['contracts']);
    expect(stage.seen()).toEqual({
      status: 'error',
      reason: 'contracts',
      hasContracts: true,
      isHalf: true,
    });
  });

  it('gone again after the second write of the contracts: unsaved after the cycle, and "Save" goes on by itself', async () => {
    const stage = setup([RETURNED, RETURNED], [{ ok: LOST }]);

    stage.move();
    expect(await stage.save()).toEqual([
      'schema',
      'contracts, untouched',
      'schema',
      'contracts, untouched',
    ]);
    expect(stage.seen().status).toBe('saved');
  });
});
