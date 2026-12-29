// @vitest-environment node
// SSD-798, stage B (tester): the table of K-2, every row at the level of the writer, and the places the plan names the
// most dangerous (its section 5). The saves are scripted; the store, the history and the persistence are the real ones.
import { describe, expect, it } from 'vitest';
import '../../../src/editor/core/contract-commands';
import { createEditorStore } from '../../../src/editor';
import { createPersistence } from '../../../src/editor/persistence';
import { X, contractsOf, schemaOf } from '../../storage/stale-project/support';

type Answer = { ok?: object; fail?: object; during?: () => void };
const LOST = { schemaLost: true };
const WRITTEN = { schemaWritten: true };
const MOVED = { schemaMoved: true };
const RETURNED = { ok: { schemaReturned: true } };

function setup(schema: Answer[], contracts: Answer[]) {
  const base = schemaOf(X.id, X.name) as unknown as { edges: object[] };
  const store = createEditorStore({
    ...base,
    edges: base.edges.map((e) => ({ ...e, contractCount: 1 })),
  } as never);
  const doc = contractsOf(X.id) as unknown as { edges: { e_1: object[] } };

  doc.edges.e_1 = doc.edges.e_1.map((c) => ({ ...c, responsibility: { from: 'A' } }));
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, { kind: 'doc', doc: doc as never });
  expect(store.getState().contracts.kind).toBe('ready');
  const log: string[] = [];
  const answer = (name: string, all: Answer[], part = name) => {
    log.push(name);
    const next = all.shift() ?? {};

    next.during?.();

    if (next.fail) {
      throw Object.assign(new Error(part), next.fail);
    }

    return next.ok;
  };

  const persistence = createPersistence({
    store,
    getAutosave: () => false,
    // a write that puts the sheet only where there is none is told from the ordinary one (SSD-944, FR-5)
    saveSchema: async (_schema, onlyGone?: true) =>
      answer(onlyGone ? 'schema, only if gone' : 'schema', schema, 'schema'),
    saveContracts: async (_doc, untouched?: true) =>
      answer(untouched ? 'contracts, untouched' : 'contracts', contracts),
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
      contracts: !persistence.contractsSettled(),
      half: store.getState().linkedHalfSaved,
    }),
  };
}

interface Row {
  row: string;
  schema: Answer[];
  contracts: Answer[];
  writes: string[];
  /** What is told after the save; `contracts`: they are unsaved; `half`: "Don't save" is closed. */
  then: { reason: string; contracts: boolean; half: boolean };
  /** The next save, when nothing refuses: X that was gone answers that its record came back. */
  next: string[];
}
const ROWS: Row[] = [
  {
    row: '1: X is in the project, x.json is not written',
    schema: [{ fail: {} }],
    contracts: [{}],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', contracts: false, half: true },
    next: ['schema'],
  },
  {
    row: '2: both files are written, the stamp is not',
    schema: [{ fail: WRITTEN }],
    contracts: [{}],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', contracts: false, half: false },
    next: ['schema'],
  },
  {
    row: '3: X is gone, no file is written',
    schema: [{ fail: LOST }],
    contracts: [{ fail: LOST }],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', contracts: true, half: false },
    next: ['contracts', 'schema'],
  },
  {
    row: '4: X is gone, x.json is written, project.json is not, no contracts beside it',
    schema: [{ fail: { ...WRITTEN, ...LOST } }, RETURNED],
    contracts: [{ fail: LOST }],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', contracts: true, half: false },
    next: ['schema', 'contracts'],
  },
  {
    row: '5: the same, the contracts were written before (G-26)',
    schema: [{ fail: { ...WRITTEN, ...LOST } }, RETURNED],
    contracts: [{ ok: LOST }],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', contracts: true, half: false },
    next: ['schema', 'contracts, untouched'],
  },
  {
    row: '6: x.json was written and went, the repeat wrote nothing',
    schema: [{ fail: { ...WRITTEN, ...MOVED, ...LOST } }, RETURNED],
    contracts: [{ ok: LOST }],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', contracts: false, half: true },
    next: ['schema', 'contracts, untouched'],
  },
  {
    row: '7: project.json names another file, the repeat is refused',
    schema: [{ fail: { ...WRITTEN, ...MOVED } }],
    contracts: [{}],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', contracts: false, half: true },
    next: ['schema'],
  },
  {
    row: '8: X came back, the contracts are refused',
    schema: [RETURNED],
    contracts: [{ fail: LOST }, { fail: {} }],
    writes: ['contracts', 'schema', 'contracts'],
    then: { reason: 'contracts', contracts: true, half: false },
    next: ['contracts'],
  },
  {
    row: '9: X is gone, its contracts are written, x.json is refused (G-26)',
    schema: [{ fail: LOST }, RETURNED],
    contracts: [{ ok: LOST }],
    writes: ['contracts', 'schema'],
    then: { reason: 'schema', contracts: false, half: true },
    next: ['schema', 'contracts, untouched'],
  },
];

describe('the table of K-2: a reversal, and what the answers of the storage make of it', () => {
  it.each(ROWS)('$row', async ({ schema, contracts, writes, then, next }) => {
    const s = setup(schema, contracts);

    s.reverse();
    expect(await s.save()).toEqual(writes);
    expect(s.seen()).toEqual({ status: 'error', ...then });
    expect(await s.save()).toEqual(next);
    expect(s.seen()).toEqual({ status: 'saved', reason: null, contracts: false, half: false });
    expect(await s.save()).toEqual([]);
  });

  it('6 beside 4: `schemaMoved` is stronger than `schemaLost`, the contracts are not asked for', async () => {
    const s = setup([{ fail: { ...WRITTEN, ...MOVED, ...LOST } }], []);

    s.move();
    expect(await s.save()).toEqual(['schema']);
    expect(s.seen()).toEqual({ status: 'error', reason: 'schema', contracts: false, half: false });
  });
});

describe('the dangerous places of the plan', () => {
  it('1: a field alone, the contracts are written, x.json is refused: never "saved", not for a moment', async () => {
    const s = setup([{ fail: LOST }], [{ ok: LOST }]);

    s.retitle();
    const quiet: boolean[] = [];

    s.store.subscribe(() => quiet.push(s.persistence.hasUnsavedChanges()));
    expect(await s.save()).toEqual(['contracts', 'schema']);
    // the listeners of the store hear that the contracts are saved, and the schema is unsaved by then
    expect(quiet.length).toBeGreaterThan(0);
    expect(quiet).not.toContain(false);
    expect(s.seen()).toEqual({ status: 'error', reason: 'schema', contracts: false, half: false });
    expect(s.persistence.hasUnsavedChanges()).toBe(true);
    expect(await s.save()).toEqual(['schema']);
    expect(s.seen().status).toBe('saved');
  });

  it('2: the contracts nobody changed are "untouched" from the refusal of project.json to the write that passes', async () => {
    const s = setup([{ fail: { ...WRITTEN, ...LOST } }, RETURNED], [{ fail: {} }, { fail: {} }]);

    s.move();
    expect(await s.save()).toEqual(['schema']);
    expect(await s.save()).toEqual(['schema', 'contracts, untouched']);
    expect(await s.save()).toEqual(['contracts, untouched']);
    expect(await s.save()).toEqual(['contracts, untouched']);
    s.retitle();
    expect(await s.save()).toEqual(['contracts']);
  });

  it('2: contracts edited before X came back are not "untouched"', async () => {
    const s = setup([RETURNED], []);

    s.move();
    s.retitle();
    expect(await s.save()).toEqual(['schema', 'contracts']);
  });

  it('3: the reversal is undone while x.json is written: the marks are of what was written', async () => {
    const act = { during: () => {} };
    const s = setup(
      [{ fail: { ...WRITTEN, ...LOST }, during: () => act.during() }],
      [{ fail: LOST }],
    );

    act.during = () => s.store.getState().undo();
    s.reverse();
    await s.save();
    // on the disk: the turned schema alone, so no half; in the window: neither, and both are to be written
    expect(s.seen()).toEqual({ status: 'error', reason: 'schema', contracts: true, half: false });
    expect(s.store.getState().linkedUnsaved).toBe(true);
    expect(s.persistence.hasUnsavedChanges()).toBe(true);
  });

  it('3: the same when X came back and the contracts are refused', async () => {
    const act = { during: () => {} };
    const s = setup([{ ...RETURNED, during: () => act.during() }], [{ fail: LOST }, { fail: {} }]);

    act.during = () => s.store.getState().undo();
    s.reverse();
    await s.save();
    expect(s.seen()).toMatchObject({ status: 'error', contracts: true, half: false });
  });

  it('one pass a cycle, whoever began it', async () => {
    const s = setup([RETURNED], [{ fail: LOST }, { fail: LOST }]);

    s.retitle();
    expect(await s.save()).toEqual(['contracts', 'schema', 'contracts']);
    expect(s.seen()).toMatchObject({ status: 'error', contracts: true });
  });

  it('one pass a cycle also when the schema of it is written already', async () => {
    const s = setup([RETURNED, RETURNED], [{ fail: LOST }]);

    s.move();
    s.retitle();
    expect(await s.save()).toEqual(['schema', 'contracts']);
    expect(s.seen()).toMatchObject({ status: 'error', contracts: true, half: false });
    // the sheet nobody edited since is looked for first, and never written over another one (G-13, G-14 of SSD-944)
    expect(await s.save()).toEqual(['schema, only if gone', 'contracts']);
    expect(s.seen()).toMatchObject({ status: 'saved', contracts: false });
  });

  it('a refusal without the sign keeps the order: the schema of a reversal waits (FR-4)', async () => {
    const s = setup([], [{ fail: {} }, { fail: { contractsWritten: true } }]);

    s.reverse();
    expect(await s.save()).toEqual(['contracts']);
    expect(await s.save()).toEqual(['contracts']);
    expect(s.seen()).toEqual({ status: 'error', reason: 'contracts', contracts: true, half: true });
  });

  it('gone again after the second write of the contracts: unsaved after the cycle, and "Save" goes on by itself', async () => {
    const s = setup([RETURNED, RETURNED], [{ ok: LOST }]);

    s.move();
    expect(await s.save()).toEqual([
      'schema',
      'contracts, untouched',
      'schema',
      'contracts, untouched',
    ]);
    expect(s.seen().status).toBe('saved');
  });
});
