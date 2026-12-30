import { describe, expect, it, vi } from 'vitest';
import type { PersistableStore } from '@/common/types/editor/persistable-store';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { MERGE_WINDOW_MS, createEditorStore } from './store';
import {
  createClock,
  contractsDoc,
  contractsOfEdge,
  contractsSchema,
  http,
  readyDoc,
  readyStore,
  written,
} from './test-support';
import { run, setValue } from './testing/contract-store';

describe('isDirtyPart by part', () => {
  it('a contract text edit makes the contracts dirty and the schema not; a schema edit the other way', () => {
    const { store } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'X'));
    expect(store.getState()).toMatchObject({
      hasUnsavedSchema: false,
      hasUnsavedContracts: true,
      isDirty: true,
    });
    store.getState().undo();
    store.getState().redo();
    store.getState().markSaved('contracts');
    expect(store.getState()).toMatchObject({
      hasUnsavedSchema: false,
      hasUnsavedContracts: false,
      isDirty: false,
    });
    run(store, { type: 'renameSchema', name: 'Renamed' });
    expect(store.getState()).toMatchObject({
      hasUnsavedSchema: true,
      hasUnsavedContracts: false,
      isDirty: true,
    });
  });

  it('an undo to the saved state of the part makes it clean, and the other part keeps its flag', () => {
    const { store, clock } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'X'));
    store.getState().markSaved('contracts');
    clock.advance(10 * MERGE_WINDOW_MS);
    run(store, { type: 'renameSchema', name: 'Renamed' });
    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'Y'));
    expect(store.getState()).toMatchObject({ hasUnsavedSchema: true, hasUnsavedContracts: true });
    store.getState().undo();
    expect(store.getState()).toMatchObject({ hasUnsavedSchema: true, hasUnsavedContracts: false });
    store.getState().undo();
    expect(store.getState()).toMatchObject({ hasUnsavedSchema: false, hasUnsavedContracts: false });
  });

  it('markSaved of one part leaves the other dirty; the revisions are not moved by it', () => {
    const { store } = readyStore();

    run(store, { type: 'addContract', edgeId: 'web', contract: http('h3') });
    run(store, { type: 'renameSchema', name: 'R' });
    const revs = [store.getState().schemaRevision, store.getState().contractsRevision];

    store.getState().markSaved('schema');
    expect(store.getState()).toMatchObject({ hasUnsavedSchema: false, hasUnsavedContracts: true });
    store.getState().markSaved('contracts');
    expect(store.getState()).toMatchObject({
      hasUnsavedSchema: false,
      hasUnsavedContracts: false,
      isDirty: false,
    });
    expect([store.getState().schemaRevision, store.getState().contractsRevision]).toEqual(revs);
  });

  it('markSaved without a part is the schema (the callers that know no contracts)', () => {
    const { store } = readyStore();

    run(store, { type: 'addContract', edgeId: 'web', contract: http('h3') });
    store.getState().markSaved();
    expect(store.getState()).toMatchObject({ hasUnsavedSchema: false, hasUnsavedContracts: true });
  });

  it('a step of the contracts that changes the index makes the schema dirty too, and saving both cleans both', () => {
    const { store } = readyStore();

    run(store, { type: 'removeContract', edgeId: 'web', contractId: 'h1' });
    expect(store.getState()).toMatchObject({ hasUnsavedSchema: true, hasUnsavedContracts: true });
    store.getState().markSaved('schema');
    store.getState().markSaved('contracts');
    expect(store.getState().isDirty).toBe(false);
  });
});

describe('typing into a field', () => {
  it('the same field within the window is one entry; one undo returns the text from before the typing', () => {
    const { store, clock } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'L'));
    clock.advance(300);
    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'Li'));
    clock.advance(MERGE_WINDOW_MS);
    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'Lis'));
    expect(contractsOfEdge(store, 'web')[0]!['title']).toBe('Lis');
    store.getState().undo();
    expect(contractsOfEdge(store, 'web')[0]!['title']).toBe('List');
    expect(store.getState().canUndo).toBe(false);
    store.getState().redo();
    expect(contractsOfEdge(store, 'web')[0]!['title']).toBe('Lis');
  });

  it('after a pause longer than the window it is a new entry', () => {
    const { store, clock } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'L'));
    clock.advance(MERGE_WINDOW_MS + 1);
    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'Li'));
    store.getState().undo();
    expect(contractsOfEdge(store, 'web')[0]!['title']).toBe('L');
    expect(store.getState().canUndo).toBe(true);
  });

  it('another field, another contract or another edge is a new entry', () => {
    const { store } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'A'));
    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['description'], 'B'));
    run(store, setValue({ edgeId: 'web', contractId: 'h2' }, ['description'], 'C'));
    run(store, setValue({ edgeId: 'out', contractId: 'a' }, ['title'], 'D'));
    const revision = store.getState().contractsRevision;
    let undone = 0;

    while (store.getState().canUndo) {
      store.getState().undo();
      undone += 1;
    }

    expect(undone).toBe(4);
    expect(store.getState().contractsRevision).not.toBe(revision);
    expect(written(store)).toEqual(written(readyStore().store));
  });

  it('the save of the contracts closes the merging: the next typing is a new entry, the saved text is one undo away', () => {
    const { store } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'Li'));
    store.getState().markSaved('contracts');
    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'Lis'));
    store.getState().undo();
    expect(contractsOfEdge(store, 'web')[0]!['title']).toBe('Li');
    expect(store.getState().hasUnsavedContracts).toBe(false);
  });

  it('the save of the schema does not close the merging of the contracts', () => {
    const { store } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'Li'));
    store.getState().markSaved('schema');
    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'Lis'));
    store.getState().undo();
    expect(contractsOfEdge(store, 'web')[0]!['title']).toBe('List');
  });
});

describe('the schema commands leave the contracts alone', () => {
  const SCHEMA_COMMANDS: EditorCommand[] = [
    { type: 'addNode', args: { id: 'n1', type: 'service', name: 'N1', position: { x: 1, y: 1 } } },
    { type: 'updateNode', id: 'order', patch: { name: 'Order 2' } },
    { type: 'moveNodes', moves: [{ id: 'order', x: 7, y: 7 }] },
    { type: 'removeNodes', ids: ['billing'] },
    { type: 'addEdge', args: { id: 'e_new', type: 'http', from: 'order', to: 'pay' } },
    { type: 'updateEdge', id: 'web', patch: { name: 'Web' } },
    { type: 'removeEdges', ids: ['web', 'in'] },
    { type: 'removeSelection', nodes: ['pay'], edges: ['out'] },
    { type: 'renameSchema', name: 'Renamed' },
    { type: 'setEdgeWaypoints', id: 'web', waypoints: [{ x: 1, y: 2 }] },
  ];

  it.each(SCHEMA_COMMANDS.map((command) => [command.type, command] as const))(
    '%s: the same phase object and the same document; the scope is the schema',
    (_type, command) => {
      const { store } = readyStore();
      const before = store.getState().contracts;
      const revision = store.getState().contractsRevision;

      run(store, command);
      expect(store.getState().contracts).toBe(before);
      expect(readyDoc(store)).toBe((before as { doc: ContractsFile }).doc);
      expect(store.getState().contractsRevision).toBe(revision);
      expect(store.getState().hasUnsavedContracts).toBe(false);
      expect(store.getState().undoScope).toEqual({ kind: 'schema' });
      store.getState().undo();
      store.getState().redo();
      expect(store.getState().contracts).toBe(before);
    },
  );

  it('a removed edge with contracts: the document stays, the undo brings the edge back with its index', () => {
    const { store } = readyStore();
    const before = written(store);

    run(store, { type: 'removeEdges', ids: ['web'] });
    expect(store.getState().schema.edges.some((edge) => edge.id === 'web')).toBe(false);
    expect(written(store).contracts).toBe(before.contracts);
    store.getState().undo();
    expect(written(store)).toEqual(before);
    expect(store.getState().schema.edges.find((edge) => edge.id === 'web')?.contractCount).toBe(2);
  });

  it('the same while the contracts are not loaded: the record is not an orphan after the load', () => {
    const store = createEditorStore(contractsSchema());

    run(store, { type: 'removeEdges', ids: ['web'] });
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'doc', doc: contractsDoc() });
    expect(contractsOfEdge(store, 'web')).toHaveLength(2);
    store.getState().undo();
    expect(store.getState().schema.edges.find((edge) => edge.id === 'web')?.contractCount).toBe(2);
    expect(store.getState().hasUnsavedSchema).toBe(false);
  });

  it('removing a node takes its edges, the contracts stay; the undo of the whole step brings them all back', () => {
    const { store } = readyStore();
    const before = written(store);

    run(store, { type: 'removeNodes', ids: ['billing'] });
    expect(written(store).contracts).toBe(before.contracts);
    store.getState().undo();
    expect(written(store)).toEqual(before);
  });
});

describe('the index after an undo or a redo while the document is held', () => {
  const countOf = (store: EditorStore, id: string) =>
    store.getState().schema.edges.find((edge) => edge.id === id)?.contractCount;

  /** The index of `web` on disk says 5, the document has 2; `web` is removed before the load. */
  function removedBeforeLoad() {
    const schema = contractsSchema();
    const stale = {
      ...schema,
      edges: schema.edges.map((edge) => (edge.id === 'web' ? { ...edge, contractCount: 5 } : edge)),
    };
    const clock = createClock();
    const store = createEditorStore(stale, { now: clock.now });

    run(store, { type: 'removeEdges', ids: ['web'] });
    store.getState().markSaved('schema');
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'doc', doc: contractsDoc() });

    return store;
  }

  it('the undo of a removed edge brings it back with the index of the document, not of the step', () => {
    const store = removedBeforeLoad();

    store.getState().undo();
    expect(countOf(store, 'web')).toBe(2);
  });

  it('the reconciliation is outside the history: the revisions, the flags and the steps are those of the undo', () => {
    const store = removedBeforeLoad();
    const before = store.getState();

    store.getState().undo();
    const after = store.getState();

    expect(after.schemaRevision).not.toBe(before.schemaRevision);
    expect(after.contractsRevision).toBe(before.contractsRevision);
    expect([after.canUndo, after.canRedo]).toEqual([false, true]);
    expect([after.hasUnsavedSchema, after.hasUnsavedContracts]).toEqual([true, false]);
    expect(after.redoScope).toEqual({ kind: 'schema' });
    // The redo takes the edge away again, and a second undo brings it back right as before
    store.getState().redo();
    expect(countOf(store, 'web')).toBeUndefined();
    expect(store.getState().schema.edges.some((edge) => edge.id === 'web')).toBe(false);
    store.getState().undo();
    expect(countOf(store, 'web')).toBe(2);
  });

  it('the redo of an added edge returns it with the index of the document', () => {
    const store = createEditorStore(contractsSchema());

    run(store, {
      type: 'addEdge',
      args: { id: 'fresh', type: 'http', from: 'order', to: 'billing' },
    });
    store.getState().undo();
    const doc = { ...contractsDoc(), edges: { ...contractsDoc().edges, fresh: [http('f1')] } };
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'doc', doc });
    expect(readyDoc(store).edges['fresh']).toHaveLength(1);
    store.getState().redo();
    expect(countOf(store, 'fresh')).toBe(1);
    expect(store.getState().canRedo).toBe(false);
  });

  it('an undo of a step that returns no edge leaves the schema as the step made it (the same object)', () => {
    const { store } = readyStore();

    run(store, { type: 'moveNodes', moves: [{ id: 'order', x: 5, y: 5 }] });
    const edges = store.getState().schema.edges;

    store.getState().undo();
    expect(store.getState().schema.edges).toBe(edges);
  });

  it('while the contracts are not loaded the undo does not reconcile: the index comes from the step', () => {
    const schema = contractsSchema();
    const stale = {
      ...schema,
      edges: schema.edges.map((edge) => (edge.id === 'web' ? { ...edge, contractCount: 5 } : edge)),
    };
    const store = createEditorStore(stale);

    run(store, { type: 'removeEdges', ids: ['web'] });
    store.getState().undo();
    expect(countOf(store, 'web')).toBe(5);
  });
});

describe('a step of the contracts that cannot be applied is not skipped silently', () => {
  it('the undo and the redo of a step of the contracts throw when the document is not held', () => {
    for (const phase of ['unloaded', 'loading'] as const) {
      const { store } = readyStore();

      run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'X'));
      // The invariant "a step of the contracts holds the document" is broken from outside
      store.setState({ contracts: { kind: phase } });
      expect(() => store.getState().undo()).toThrow(`the contracts are ${phase}`);
    }

    const { store } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'X'));
    store.getState().undo();
    store.setState({ contracts: { kind: 'unloaded' } });
    expect(() => store.getState().redo()).toThrow('the contracts are unloaded');
  });

  it('a step of the schema alone still walks while the document is not held', () => {
    const store = createEditorStore(contractsSchema());

    run(store, { type: 'renameSchema', name: 'Renamed' });
    expect(() => store.getState().undo()).not.toThrow();
    expect(() => store.getState().redo()).not.toThrow();
    expect(store.getState().schema.name).toBe('Renamed');
  });

  it('a step of the contracts walks as before while the document is held', () => {
    const { store } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'X'));
    expect(() => store.getState().undo()).not.toThrow();
    expect(contractsOfEdge(store, 'web')[0]!['title']).toBe('List');
  });
});

describe('the store is what persistence reads (7.6)', () => {
  it('has the fields of PersistableState and the writer can save by part', () => {
    const { store } = readyStore();
    const persistable: PersistableStore = store;
    const state = persistable.getState();

    expect(state.contracts.kind).toBe('ready');
    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'X'));
    const edited = persistable.getState();

    expect(edited).toMatchObject({ hasUnsavedSchema: false, hasUnsavedContracts: true });
    expect(edited.contractsRevision).not.toBe(state.contractsRevision);
    expect(edited.schemaRevision).toBe(state.schemaRevision);
    edited.markSaved('contracts');
    expect(persistable.getState().hasUnsavedContracts).toBe(false);
  });

  it('a revision of a part is not moved by an edit outside the history, a dirty flag neither', () => {
    const { store } = readyStore();
    const before = store.getState();

    store.setState({ schema: { ...before.schema } });
    expect(store.getState().schemaRevision).toBe(before.schemaRevision);
    expect(store.getState().hasUnsavedSchema).toBe(false);
  });
});

describe('the reversal of an edge needs the chunk of the contracts too', () => {
  it('without the registered body the step is refused as unavailable, with nothing applied; after the registration it runs', async () => {
    // A fresh module graph starts as the first load of the app does: no contract operations registered
    vi.resetModules();
    const support = await import('./test-support');
    const { store } = support.readyStore();
    const before = store.getState();

    const refused = store.getState().dispatch({ type: 'reverseEdge', id: 'in' });

    expect(refused.ok).toBe(false);

    if (!refused.ok) {
      expect(refused.error.code).toBe('contracts_unavailable');
    }

    expect(store.getState().schema).toBe(before.schema);
    expect(store.getState().canUndo).toBe(false);

    await import('./contract-commands');
    expect(store.getState().dispatch({ type: 'reverseEdge', id: 'in' })).toEqual({ ok: true });
    expect(store.getState().undoScope).toEqual({ kind: 'reversal', edges: ['in'] });
  });

  it('a reversal in the history does not make the schema commands touch the contracts', () => {
    const { store } = readyStore();

    run(store, { type: 'reverseEdge', id: 'in' });
    const doc = readyDoc(store);

    run(store, { type: 'renameSchema', name: 'R' });
    expect(readyDoc(store)).toBe(doc);
  });
});
