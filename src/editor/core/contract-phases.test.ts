import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { abcSchema, blankSchema } from '@/model/fixtures';
import { emptyContractsFile } from '@/model/contracts';
import { HISTORY_LIMIT, MERGE_WINDOW_MS, createEditorStore } from './store';
import {
  createClock,
  contractsDoc,
  contractsOfEdge,
  contractsSchema,
  http,
  readyDoc,
  readyStore,
} from './test-support';
import { run, setValue } from './testing/contract-store';

describe('the phases of the contracts', () => {
  const fresh = () => createEditorStore(contractsSchema(), { now: createClock().now });
  const doc = (): { kind: 'doc'; doc: ContractsFile } => ({ kind: 'doc', doc: contractsDoc() });

  it('starts unloaded and without a document', () => {
    expect(fresh().getState().contracts).toEqual({ kind: 'unloaded' });
  });

  it('beginContractsLoad: unloaded → loading and a token', () => {
    const store = fresh();
    const token = store.getState().beginContractsLoad();

    expect(typeof token).toBe('number');
    expect(store.getState().contracts).toEqual({ kind: 'loading' });
  });

  it('beginContractsLoad: blocked → loading, with a token the old load cannot use', () => {
    const store = fresh();
    const first = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(first, {
      kind: 'blocked',
      block: { code: 'io', path: 'p', detail: 'x' },
    });
    expect(store.getState().contracts).toEqual({
      kind: 'blocked',
      block: { code: 'io', path: 'p', detail: 'x' },
    });
    const second = store.getState().beginContractsLoad();

    expect(second).not.toBe(first);
    expect(store.getState().contracts).toEqual({ kind: 'loading' });
    store.getState().settleContractsLoad(first, doc());
    expect(store.getState().contracts).toEqual({ kind: 'loading' });
    store.getState().settleContractsLoad(second, doc());
    expect(store.getState().contracts.kind).toBe('ready');
  });

  it('beginContractsLoad in loading or ready changes nothing: no second read (the current token)', () => {
    const store = fresh();
    const token = store.getState().beginContractsLoad();

    expect(store.getState().beginContractsLoad()).toBe(token);
    store.getState().settleContractsLoad(token, doc());
    const ready = store.getState().contracts;

    expect(store.getState().beginContractsLoad()).toBe(token);
    expect(store.getState().contracts).toBe(ready);
  });

  it('cancelContractsLoad: loading → unloaded; a late settle with the old token does not put the document in memory (Gherkin)', () => {
    const store = fresh();
    const token = store.getState().beginContractsLoad();

    store.getState().cancelContractsLoad();
    expect(store.getState().contracts).toEqual({ kind: 'unloaded' });
    store.getState().settleContractsLoad(token, doc());
    expect(store.getState().contracts).toEqual({ kind: 'unloaded' });
    expect(JSON.stringify(store.getState())).not.toContain('OrderCreated');
  });

  it('cancelContractsLoad grows the token: the next load has a new one', () => {
    const store = fresh();
    const first = store.getState().beginContractsLoad();

    store.getState().cancelContractsLoad();
    const second = store.getState().beginContractsLoad();

    expect(second).toBeGreaterThan(first);
    store.getState().settleContractsLoad(first, doc());
    expect(store.getState().contracts).toEqual({ kind: 'loading' });
    store.getState().settleContractsLoad(second, doc());
    expect(store.getState().contracts.kind).toBe('ready');
  });

  it('cancelContractsLoad outside loading does nothing (and does not retire a token)', () => {
    const store = fresh();

    store.getState().cancelContractsLoad();
    expect(store.getState().contracts).toEqual({ kind: 'unloaded' });
    const { store: ready } = readyStore();
    const held = ready.getState().contracts;

    ready.getState().cancelContractsLoad();
    expect(ready.getState().contracts).toBe(held);
  });

  it('settleContractsLoad outside loading changes nothing', () => {
    const store = fresh();
    const state = store.getState();

    store.getState().settleContractsLoad(0, doc());
    store.getState().settleContractsLoad(1, doc());
    expect(store.getState()).toBe(state);
    const { store: ready } = readyStore();
    const token = ready.getState().beginContractsLoad();
    const held = ready.getState().contracts;

    ready.getState().settleContractsLoad(token, { kind: 'absent', path: 'c.json' });
    ready
      .getState()
      .settleContractsLoad(token, { kind: 'blocked', block: { code: 'corrupt', path: 'p' } });
    expect(ready.getState().contracts).toBe(held);
  });

  it('settleContractsLoad with a foreign token changes neither phase nor schema', () => {
    const store = fresh();
    const token = store.getState().beginContractsLoad();
    const state = store.getState();

    store.getState().settleContractsLoad(token + 1, doc());
    store.getState().settleContractsLoad(token - 1, { kind: 'absent', path: 'c.json' });
    store
      .getState()
      .settleContractsLoad(-1, { kind: 'blocked', block: { code: 'corrupt', path: 'p' } });
    expect(store.getState()).toBe(state);
  });

  it('absent while the index promises contracts: blocked missing with the sum of the index', () => {
    const store = fresh();
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'absent', path: 'c.json' });
    const { contracts } = store.getState();

    expect(contracts.kind).toBe('blocked');

    if (contracts.kind === 'blocked') {
      expect(contracts.block).toEqual({ code: 'missing', path: 'c.json', expected: 5 });
    }
  });

  it('absent: the path of the input reaches blocked missing, not an empty string', () => {
    const store = fresh();
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'absent', path: 'proj/contracts.json' });
    expect(store.getState().contracts).toEqual({
      kind: 'blocked',
      block: { code: 'missing', path: 'proj/contracts.json', expected: 5 },
    });
  });

  it('absent and the sum of the index is 0: an empty document, ready', () => {
    const store = createEditorStore(abcSchema());
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'absent', path: 'c.json' });
    expect(store.getState().contracts).toEqual({
      kind: 'ready',
      doc: emptyContractsFile(abcSchema().id),
    });
    expect(store.getState().hasUnsavedContracts).toBe(false);
  });

  it('an index that is no count (−3, 0, a text) does not promise contracts', () => {
    const bad = blankSchema({
      nodes: [
        { id: 'a', type: 'client', name: 'A' },
        { id: 'b', type: 'service', name: 'B' },
      ],
      edges: [
        { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: -3 },
        {
          id: 'e2',
          type: 'http',
          from: { node: 'a' },
          to: { node: 'b' },
          contractCount: 'many' as unknown as number,
        },
      ],
    });
    const store = createEditorStore(bad);
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'absent', path: 'c.json' });
    expect(store.getState().contracts.kind).toBe('ready');
    expect(store.getState().schema.edges.map((edge) => 'contractCount' in edge)).toEqual([
      false,
      false,
    ]);
  });

  it('blocked: the phase carries the reason', () => {
    const store = fresh();
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, {
      kind: 'blocked',
      block: { code: 'foreign', path: 'schemas/a.contracts.json', ownerId: 'sch_9' },
    });
    expect(store.getState().contracts).toEqual({
      kind: 'blocked',
      block: { code: 'foreign', path: 'schemas/a.contracts.json', ownerId: 'sch_9' },
    });
  });

  it('a blocked load does not touch the schema or the history', () => {
    const store = fresh();
    const state = store.getState();
    const token = state.beginContractsLoad();

    store
      .getState()
      .settleContractsLoad(token, { kind: 'blocked', block: { code: 'corrupt', path: 'p' } });
    expect(store.getState().schema).toBe(state.schema);
    expect(store.getState().canUndo).toBe(false);
  });

  it('replaceSchema retires the document and the load of the old schema', () => {
    const { store } = readyStore();

    store.getState().replaceSchema(contractsSchema());
    expect(store.getState().contracts).toEqual({ kind: 'unloaded' });
    const token = store.getState().beginContractsLoad();

    store.getState().replaceSchema(contractsSchema());
    store.getState().settleContractsLoad(token, doc());
    expect(store.getState().contracts).toEqual({ kind: 'unloaded' });
    expect(store.getState()).toMatchObject({
      canUndo: false,
      hasUnsavedSchema: false,
      hasUnsavedContracts: false,
    });
  });
});

describe('the settle of a load changes nothing in the history', () => {
  /** A schema with a wrong index and a document with the record of an edge the session never had. */
  function setup() {
    const schema = contractsSchema();
    const wrong = {
      ...schema,
      edges: schema.edges.map((edge) => {
        if (edge.id === 'web') {
          return { ...edge, contractCount: 9 };
        }

        if (edge.id === 'in') {
          return { ...edge, contractCount: undefined };
        }

        return edge;
      }),
    };
    const doc = { ...contractsDoc(), edges: { ...contractsDoc().edges, ghost: [http('g1')] } };
    const clock = createClock();
    const store = createEditorStore(wrong, { now: clock.now });

    return { store, doc };
  }

  it('drops the records of unknown edges and reconciles the index', () => {
    const { store, doc } = setup();
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'doc', doc });
    const loaded = readyDoc(store);

    expect(Object.keys(loaded.edges).sort()).toEqual(['elsewhere', 'in', 'out', 'web']);
    const counts = Object.fromEntries(
      store.getState().schema.edges.map((edge) => [edge.id, edge.contractCount]),
    );

    expect(counts).toMatchObject({ web: 2, in: 1, out: 1, elsewhere: 1 });
    expect(counts['pay']).toBeUndefined();
  });

  it('on a clean store: no revision moves, no step, nothing unsaved', () => {
    const { store, doc } = setup();
    const state = store.getState();
    const token = state.beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'doc', doc });
    const after = store.getState();

    expect([after.schemaRevision, after.contractsRevision]).toEqual([
      state.schemaRevision,
      state.contractsRevision,
    ]);
    expect([
      after.canUndo,
      after.canRedo,
      after.isDirty,
      after.hasUnsavedSchema,
      after.hasUnsavedContracts,
    ]).toEqual([false, false, false, false, false]);
    expect([after.undoScope, after.redoScope]).toEqual([null, null]);
    expect(after.schema).not.toBe(state.schema);
  });

  it('on a store with steps and unsaved edits: the same revisions, the same flags, the same undo', () => {
    const { store, doc } = setup();

    run(store, { type: 'renameSchema', name: 'Renamed' });
    run(store, { type: 'moveNodes', moves: [{ id: 'order', x: 9, y: 9 }] });
    store.getState().markSaved('schema');
    run(store, { type: 'renameSchema', name: 'Renamed again' });
    const state = store.getState();
    const token = state.beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'doc', doc });
    const after = store.getState();

    expect([after.schemaRevision, after.contractsRevision, after.canUndo, after.canRedo]).toEqual([
      state.schemaRevision,
      state.contractsRevision,
      true,
      false,
    ]);
    expect([after.isDirty, after.hasUnsavedSchema, after.hasUnsavedContracts]).toEqual([
      true,
      true,
      false,
    ]);
    expect(after.undoScope).toBe(state.undoScope);
    // The steps still walk: both undos reach the first state and the index stays reconciled
    store.getState().undo();
    store.getState().undo();
    store.getState().undo();
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().schema.edges.find((edge) => edge.id === 'web')?.contractCount).toBe(2);
  });

  it('keeps the record of an edge that left the schema in this session, and of one added in it', () => {
    const doc = { ...contractsDoc(), edges: { ...contractsDoc().edges, fresh: [http('f1')] } };
    const store = createEditorStore(contractsSchema());

    run(store, { type: 'removeEdges', ids: ['web'] });
    run(store, {
      type: 'addEdge',
      args: { id: 'fresh', type: 'http', from: 'order', to: 'billing' },
    });
    run(store, { type: 'removeEdges', ids: ['fresh'] });
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'doc', doc });
    expect(Object.keys(readyDoc(store).edges).sort()).toEqual([
      'elsewhere',
      'fresh',
      'in',
      'out',
      'web',
    ]);
  });

  it('a document without orphans stays the same object', () => {
    const doc = contractsDoc();
    const { store } = readyStore(doc);

    expect(readyDoc(store)).toBe(doc);
  });

  it('a document with the edges of a schema replaced by replaceSchema is judged by the new schema', () => {
    const store = createEditorStore(contractsSchema());

    store.getState().replaceSchema(abcSchema());
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'doc', doc: contractsDoc() });
    expect(Object.keys(readyDoc(store).edges)).toEqual([]);
  });
});

describe('releaseContracts', () => {
  it('a document that was only read goes: unloaded, true, the schema steps still undo', () => {
    const { store } = readyStore();

    run(store, { type: 'renameSchema', name: 'R' });
    expect(store.getState().releaseContracts()).toBe(true);
    expect(store.getState().contracts).toEqual({ kind: 'unloaded' });
    store.getState().undo();
    expect(store.getState().schema.name).toBe('Overview');
  });

  it('a step of the contracts holds the document: false and the document is where it was (Gherkin)', () => {
    const { store } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'X'));
    const held = store.getState().contracts;

    expect(store.getState().releaseContracts()).toBe(false);
    expect(store.getState().contracts).toBe(held);
  });

  it('a saved part with steps is still held: the steps can be undone from the schema view', () => {
    const { store } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'X'));
    store.getState().markSaved('contracts');
    expect(store.getState().hasUnsavedContracts).toBe(false);
    expect(store.getState().releaseContracts()).toBe(false);
    store.getState().undo();
    expect(contractsOfEdge(store, 'web')[0]!['title']).toBe('List');
  });

  it('an undone step is still a step (redo): the document is held', () => {
    const { store } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'X'));
    store.getState().undo();
    expect(store.getState().releaseContracts()).toBe(false);
  });

  it('an unsaved part without steps in the history is held too: the entry fell out of the history', () => {
    const { store, clock } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'X'));

    for (let i = 0; i < HISTORY_LIMIT; i += 1) {
      clock.advance(MERGE_WINDOW_MS + 1);
      run(store, { type: 'renameSchema', name: `N${i}` });
      run(store, { type: 'moveNodes', moves: [{ id: 'order', x: i, y: i }] });
    }

    expect(store.getState().hasUnsavedContracts).toBe(true);
    const held = store.getState().contracts;

    expect(store.getState().releaseContracts()).toBe(false);
    expect(store.getState().contracts).toBe(held);
    // Once it is written the document may go
    store.getState().markSaved('contracts');
    expect(store.getState().releaseContracts()).toBe(true);
  });

  it('reconciles the index once more on the way out, outside the history', () => {
    const { store } = readyStore();
    const state = store.getState();
    const wrong = {
      ...state.schema,
      edges: state.schema.edges.map((edge) =>
        edge.id === 'web' ? { ...edge, contractCount: 7 } : edge,
      ),
    };

    store.setState({ schema: wrong });
    expect(store.getState().releaseContracts()).toBe(true);
    const after = store.getState();

    expect(after.schema.edges.find((edge) => edge.id === 'web')?.contractCount).toBe(2);
    expect([after.schemaRevision, after.canUndo, after.isDirty]).toEqual([
      state.schemaRevision,
      false,
      false,
    ]);
  });

  it('where there is no document there is nothing to hold: true, the phase stays', () => {
    const store = createEditorStore(contractsSchema());

    expect(store.getState().releaseContracts()).toBe(true);
    store.getState().beginContractsLoad();
    expect(store.getState().releaseContracts()).toBe(true);
    expect(store.getState().contracts).toEqual({ kind: 'loading' });
  });

  it('after the release the load starts from the disk again', () => {
    const { store } = readyStore();

    expect(store.getState().releaseContracts()).toBe(true);
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'doc', doc: contractsDoc() });
    expect(store.getState().contracts.kind).toBe('ready');
  });
});
