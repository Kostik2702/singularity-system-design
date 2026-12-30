import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractCommand } from '@/common/types/editor/contract-commands';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { MERGE_WINDOW_MS, createEditorStore, isInScope, scopeOf } from '@/editor/core/store';
import {
  canon,
  changedEdges,
  createDoc,
  http,
  buildSchema,
  createField,
  DEFAULT_COUNTS,
} from './support';

function createClock(start = 1_000_000) {
  let time = start;

  return {
    now: () => time,
    tick: (ms: number) => {
      time += ms;

      return time;
    },
  };
}

function loaded(schema: SchemaFile = buildSchema(), doc: ContractsFile = createDoc()) {
  const clock = createClock();
  const store = createEditorStore(schema, { now: clock.now });
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, { kind: 'doc', doc });

  return { store, clock };
}

function docOf(store: EditorStore): ContractsFile {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(`phase ${phase.kind}`);
  }

  return phase.doc;
}

function ok(store: EditorStore, command: EditorCommand) {
  const result = store.getState().dispatch(command);

  if (!result.ok) {
    throw result.error;
  }
}

function countOf(schema: SchemaFile, id: string) {
  return schema.edges.find((edge) => edge.id === id)?.contractCount ?? 0;
}

function lengthOf(doc: ContractsFile, id: string) {
  return (doc.edges[id] ?? []).length;
}

interface ContractTarget {
  edgeId: string;
  contractId: string;
}

function set(
  { edgeId, contractId }: ContractTarget,
  path: (string | number | { id: string })[],
  value: unknown,
): ContractCommand {
  return {
    type: 'setContractValue',
    edgeId,
    contractId,
    path,
    value,
  };
}

/** Each of the 10 commands; `count` — whether it changes the number of contracts (criterion 1). */
const COMMANDS: { name: string; command: ContractCommand; isCounted: boolean }[] = [
  {
    name: 'addContract',
    command: { type: 'addContract', edgeId: 'web', contract: http('h3') as never },
    isCounted: true,
  },
  {
    name: 'setContractValue',
    command: set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/z'),
    isCounted: false,
  },
  {
    name: 'removeContract',
    command: { type: 'removeContract', edgeId: 'web', contractId: 'h1' },
    isCounted: true,
  },
  {
    name: 'duplicateContract',
    command: {
      type: 'duplicateContract',
      edgeId: 'web',
      contractId: 'h1',
      newId: 'h1c',
      titleSuffix: '(copy)',
      queueNameSuffix: 'Copy',
    },
    isCounted: true,
  },
  {
    name: 'moveContract',
    command: { type: 'moveContract', edgeId: 'web', contractId: 'h2', to: 0 },
    isCounted: false,
  },
  {
    name: 'addContractPart',
    command: {
      type: 'addContractPart',
      edgeId: 'plain',
      contractId: 'p',
      path: ['payload'],
      part: createField('f5'),
    },
    isCounted: false,
  },
  {
    name: 'removeContractPart',
    command: {
      type: 'removeContractPart',
      edgeId: 'plain',
      contractId: 'p',
      path: ['payload'],
      partId: 'f0',
    },
    isCounted: false,
  },
  {
    name: 'moveContractPart',
    command: {
      type: 'moveContractPart',
      edgeId: 'plain',
      contractId: 'p',
      path: ['payload'],
      partId: 'f9',
      to: 0,
    },
    isCounted: false,
  },
  {
    name: 'joinQueueMessage',
    command: { type: 'joinQueueMessage', edgeId: 'pay', contractId: 'c' },
    isCounted: false,
  },
  {
    name: 'attachQueueMessage',
    command: {
      type: 'attachQueueMessage',
      edgeId: 'pay',
      newId: 'c2',
      source: { edgeId: 'out', contractId: 'a' },
      role: 'publishes',
    },
    isCounted: true,
  },
];

type State = ReturnType<EditorStore['getState']>;
type Doc = ReturnType<typeof docOf>;

function expectStepRecorded(
  schemaBefore: State,
  afterEdit: State,
  { docBefore, docAfter }: { docBefore: Doc; docAfter: Doc },
) {
  expect(canon(docAfter)).not.toBe(canon(docBefore));
  expect(afterEdit.canUndo).toBe(true);
  expect(afterEdit.contractsRevision).not.toBe(schemaBefore.contractsRevision);
  expect(afterEdit.hasUnsavedContracts).toBe(true);
  // scope = exactly the edges whose records changed
  expect(afterEdit.undoScope?.kind).toBe('contracts');
  expect([...(afterEdit.undoScope as unknown as { edges: string[] }).edges].sort()).toEqual(
    changedEdges(docBefore, docAfter),
  );
}

function expectCountWritten(schemaBefore: State, afterEdit: State, docAfter: Doc) {
  expect(afterEdit.schemaRevision).not.toBe(schemaBefore.schemaRevision);
  expect(afterEdit.hasUnsavedSchema).toBe(true);

  for (const edge of afterEdit.schema.edges) {
    expect(countOf(afterEdit.schema, edge.id)).toBe(lengthOf(docAfter, edge.id));
  }
}

function expectSchemaUntouched(schemaBefore: State, afterEdit: State) {
  expect(afterEdit.schema).toBe(schemaBefore.schema);
  expect(afterEdit.schemaRevision).toBe(schemaBefore.schemaRevision);
  expect(afterEdit.hasUnsavedSchema).toBe(false);
}

function expectUndone(store: EditorStore, schemaBefore: State, docBefore: Doc) {
  const afterUndo = store.getState();

  expect(canon(docOf(store))).toBe(canon(docBefore));
  expect(afterUndo.schema).toEqual(schemaBefore.schema);
  expect(afterUndo.canUndo).toBe(false);
  expect(afterUndo.hasUnsavedSchema).toBe(false);
  expect(afterUndo.hasUnsavedContracts).toBe(false);
  expect(afterUndo.schemaRevision).toBe(schemaBefore.schemaRevision);
  expect(afterUndo.contractsRevision).toBe(schemaBefore.contractsRevision);
}

describe('K1 criterion 1: each contract command is exactly one history entry', () => {
  it.each(COMMANDS)('K1 $name', ({ command, isCounted }) => {
    const { store } = loaded();
    const schemaBefore = store.getState();
    const docBefore = docOf(store);

    expect(schemaBefore.canUndo).toBe(false);
    ok(store, command);
    const afterEdit = store.getState();
    const docAfter = docOf(store);

    expectStepRecorded(schemaBefore, afterEdit, { docBefore, docAfter });

    if (isCounted) {
      expectCountWritten(schemaBefore, afterEdit, docAfter);
    } else {
      expectSchemaUntouched(schemaBefore, afterEdit);
    }

    // exactly one entry: one undo restores both parts and empties the stack
    store.getState().undo();
    expectUndone(store, schemaBefore, docBefore);
    store.getState().redo();
    expect(canon(docOf(store))).toBe(canon(docAfter));
    expect(store.getState().schema).toEqual(afterEdit.schema);
  });

  it.each(['unloaded', 'loading', 'blocked'] as const)(
    'K1.n1 phase %s: contracts_unavailable, nothing recorded',
    (phase) => {
      const store = createEditorStore(buildSchema());

      if (phase !== 'unloaded') {
        const ticket = store.getState().beginContractsLoad();

        if (phase === 'blocked') {
          store
            .getState()
            .settleContractsLoad(ticket, { kind: 'blocked', block: { code: 'io', path: 'p' } });
        }
      }

      const schemaBefore = store.getState();

      for (const { command } of COMMANDS) {
        const result = store.getState().dispatch(command);

        expect(result.ok).toBe(false);
        expect(!result.ok && result.error.code).toBe('contracts_unavailable');
      }

      const afterEdit = store.getState();

      expect(afterEdit.contracts).toBe(schemaBefore.contracts);
      expect(afterEdit.schema).toBe(schemaBefore.schema);
      expect([
        afterEdit.canUndo,
        afterEdit.schemaRevision,
        afterEdit.contractsRevision,
        afterEdit.isDirty,
      ]).toEqual([false, schemaBefore.schemaRevision, schemaBefore.contractsRevision, false]);
    },
  );

  it('K1.n2 a rejected command (unknown contract) records nothing', () => {
    const { store } = loaded();
    const docBefore = docOf(store);
    const result = store
      .getState()
      .dispatch(set({ edgeId: 'web', contractId: 'nope' }, ['path'], '/q'));

    expect(result.ok).toBe(false);
    expect(docOf(store)).toBe(docBefore);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('K2 criterion 2: isDirtyPart by part', () => {
  it('K2.1 a contract edit leaves the schema clean; a schema edit leaves the contracts clean', () => {
    const { store, clock } = loaded();

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/z'));
    expect([
      store.getState().hasUnsavedSchema,
      store.getState().hasUnsavedContracts,
      store.getState().isDirty,
    ]).toEqual([false, true, true]);
    store.getState().markSaved('contracts');
    expect(store.getState().isDirty).toBe(false);
    clock.tick(5000);
    ok(store, { type: 'renameSchema', name: 'Other' });
    expect([store.getState().hasUnsavedSchema, store.getState().hasUnsavedContracts]).toEqual([
      true,
      false,
    ]);
  });

  it('K2.2 undo to the saved state of the part makes it clean; redo dirty again', () => {
    const { store, clock } = loaded();

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/1'));
    store.getState().markSaved('contracts');
    clock.tick(5000);
    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/2'));
    expect(store.getState().hasUnsavedContracts).toBe(true);
    store.getState().undo();
    expect(store.getState().hasUnsavedContracts).toBe(false);
    store.getState().undo();
    expect(store.getState().hasUnsavedContracts).toBe(true);
    store.getState().redo();
    expect(store.getState().hasUnsavedContracts).toBe(false);
  });

  it('K2.3 a count-changing command dirties both parts; markSaved(schema) does not clean the contracts', () => {
    const { store } = loaded();

    ok(store, COMMANDS[0]!.command);
    expect([store.getState().hasUnsavedSchema, store.getState().hasUnsavedContracts]).toEqual([
      true,
      true,
    ]);
    store.getState().markSaved('schema');
    expect([store.getState().hasUnsavedSchema, store.getState().hasUnsavedContracts]).toEqual([
      false,
      true,
    ]);
    store.getState().markSaved();
    expect(store.getState().hasUnsavedContracts).toBe(true);
    store.getState().undo();
    expect([store.getState().hasUnsavedSchema, store.getState().hasUnsavedContracts]).toEqual([
      true,
      false,
    ]);
  });

  it('K2.4 (К-08-like) reconciliation at load changes the schema reference but no rev, no dirty, no history', () => {
    const clock = createClock();
    const store = createEditorStore(buildSchema({ ...DEFAULT_COUNTS, web: 5 }), { now: clock.now });

    ok(store, { type: 'renameSchema', name: 'Before' });
    const schemaBefore = store.getState();

    expect([schemaBefore.canUndo, schemaBefore.hasUnsavedSchema]).toEqual([true, true]);
    const ticket = schemaBefore.beginContractsLoad();

    schemaBefore.settleContractsLoad(ticket, { kind: 'doc', doc: createDoc() });
    const afterSettle = store.getState();

    expect(afterSettle.schema).not.toBe(schemaBefore.schema);
    expect(countOf(afterSettle.schema, 'web')).toBe(2);
    expect([
      afterSettle.schemaRevision,
      afterSettle.contractsRevision,
      afterSettle.canUndo,
      afterSettle.canRedo,
      afterSettle.hasUnsavedSchema,
      afterSettle.hasUnsavedContracts,
    ]).toEqual([
      schemaBefore.schemaRevision,
      schemaBefore.contractsRevision,
      true,
      false,
      true,
      false,
    ]);
    // undo of the earlier schema step does not bring the wrong index back
    store.getState().undo();
    expect(store.getState().schema.name).toBe('Overview');
    expect(countOf(store.getState().schema, 'web')).toBe(2);
  });
});

describe('K3 criterion 3: scope of a step', () => {
  it('K3.1 an edit of a shared queue message: the scope is every edge the fan-out touched', () => {
    const { store } = loaded();
    const docBefore = docOf(store);

    ok(store, set({ edgeId: 'out', contractId: 'a' }, ['description'], 'new'));
    const docAfter = docOf(store);
    const touched = changedEdges(docBefore, docAfter);

    expect(touched).toEqual(expect.arrayContaining(['in', 'out']));
    const scope = store.getState().undoScope!;

    expect(scope.kind).toBe('contracts');
    expect([...(scope as unknown as { edges: string[] }).edges].sort()).toEqual(touched);
    expect(isInScope(scope, ['in'])).toBe(true);
    expect(isInScope(scope, ['web'])).toBe(false);
  });

  it('K3.2 scopeIn table', () => {
    const command = { kind: 'contracts', edges: ['e1', 'e2'] } as const;
    const rows: [Parameters<typeof isInScope>[0], string[], boolean][] = [
      [null, ['e1'], false],
      [{ kind: 'schema' }, ['e1'], false],
      [{ kind: 'schema' }, [], false],
      [command, ['e1'], true],
      [command, ['e2'], true],
      [command, ['e3'], false],
      [command, [], false],
      [command, ['e3', 'e2'], true], // chain: any of the two
      [{ kind: 'contracts', edges: [] }, ['e1'], false],
    ];

    for (const [scope, ids, isWanted] of rows) {
      expect([scope, ids, isInScope(scope, ids)]).toEqual([scope, ids, isWanted]);
    }
  });

  it('K3.3 Gherkin: last step is a node move -> scopeIn(undoScope, [e_auth]) is false; schema commands give {kind: schema}', () => {
    const { store } = loaded();

    ok(store, { type: 'moveNodes', moves: [{ id: 'order', x: 9, y: 9 }] });
    expect(store.getState().undoScope).toEqual({ kind: 'schema' });
    expect(isInScope(store.getState().undoScope, ['e_auth'])).toBe(false);
    expect(isInScope(store.getState().undoScope, ['out'])).toBe(false);
    expect(scopeOf({ type: 'renameSchema', name: 'x' }, [])).toEqual({ kind: 'schema' });
  });

  it('K3.4 redoScope after undoing a contract step; scopeOf reads the edge from the patch path', () => {
    const { store } = loaded();

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/z'));
    store.getState().undo();
    expect(store.getState().redoScope).toEqual({ kind: 'contracts', edges: ['web'] });
    expect(store.getState().undoScope).toBeNull();
    const scope = scopeOf(set({ edgeId: 'x', contractId: 'y' }, ['path'], 'v'), [
      { op: 'replace', path: ['edges', 'e9', 0, 'path'], value: 'v' },
      { op: 'replace', path: ['edges', 'e8', 1, 'path'], value: 'v' },
    ]);

    expect(scope.kind).toBe('contracts');
    expect([...(scope as unknown as { edges: string[] }).edges].sort()).toEqual(['e8', 'e9']);
  });
});

describe('K4 criterion 4: input merge', () => {
  afterEach(() => vi.useRealTimers());

  const entries = (store: EditorStore) => {
    let count = 0;

    while (store.getState().canUndo) {
      store.getState().undo();
      count += 1;
    }

    return count;
  };

  it.each([
    [1, 1],
    [MERGE_WINDOW_MS - 1, 1],
    [MERGE_WINDOW_MS, 1],
    [MERGE_WINDOW_MS + 1, 2],
  ])('K4.1 same field, pause %i ms -> %i entries', (pause, want) => {
    const { store, clock } = loaded();

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/a'));
    clock.tick(pause);
    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/ab'));
    expect(entries(store)).toBe(want);
    expect(docOf(store).edges.web![0]).toMatchObject({ path: '/x' });
  });

  it('K4.2 a chain of keystrokes within the window from the LAST one is one entry (default clock, fake timers)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(5_000_000);
    const store = createEditorStore(buildSchema());
    const ticket = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(ticket, { kind: 'doc', doc: createDoc() });

    for (const value of ['/a', '/ab', '/abc', '/abcd']) {
      ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], value));
      vi.advanceTimersByTime(MERGE_WINDOW_MS - 100);
    }

    expect(entries(store)).toBe(1);
  });

  it.each([
    ['another field', set({ edgeId: 'web', contractId: 'h1' }, ['method'], 'POST')],
    ['another contract', set({ edgeId: 'web', contractId: 'h2' }, ['path'], '/q')],
    ['another edge', set({ edgeId: 'plain', contractId: 'p' }, ['name'], 'Plain2')],
  ])('K4.3 %s within the window -> a new entry', (_, second) => {
    const { store, clock } = loaded();

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/a'));
    clock.tick(10);
    ok(store, second);
    expect(entries(store)).toBe(2);
  });

  it('K4.4 an undo closes merging; markSaved(contracts) closes merging', () => {
    const { store, clock } = loaded();

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/a'));
    store.getState().markSaved('contracts');
    clock.tick(10);
    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/ab'));
    expect(store.getState().hasUnsavedContracts).toBe(true);
    store.getState().undo();
    expect(store.getState().hasUnsavedContracts).toBe(false);
    expect(docOf(store).edges.web![0]).toMatchObject({ path: '/a' });
  });
});

describe('K5 criterion 5: phases and token', () => {
  it('K5.1 begin from unloaded and blocked; begin elsewhere keeps the phase', () => {
    const store = createEditorStore(buildSchema());
    const firstToken = store.getState().beginContractsLoad();

    expect(store.getState().contracts.kind).toBe('loading');
    expect(store.getState().beginContractsLoad()).toBe(firstToken);
    store
      .getState()
      .settleContractsLoad(firstToken, { kind: 'blocked', block: { code: 'corrupt', path: 'p' } });
    expect(store.getState().contracts).toEqual({
      kind: 'blocked',
      block: { code: 'corrupt', path: 'p' },
    });
    const secondToken = store.getState().beginContractsLoad();

    expect(store.getState().contracts.kind).toBe('loading');
    expect(secondToken).not.toBe(firstToken);
    store.getState().settleContractsLoad(secondToken, { kind: 'doc', doc: createDoc() });
    const ready = store.getState().contracts;

    expect(ready.kind).toBe('ready');
    store.getState().beginContractsLoad();
    expect(store.getState().contracts).toBe(ready);
  });

  it('K5.2 Gherkin: late result after cancel is not taken; cancel outside loading does nothing', () => {
    const store = createEditorStore(buildSchema());
    const before = store.getState().contracts;

    store.getState().cancelContractsLoad();
    expect(store.getState().contracts).toBe(before);
    const ticket = store.getState().beginContractsLoad();

    store.getState().cancelContractsLoad();
    expect(store.getState().contracts).toEqual({ kind: 'unloaded' });
    store.getState().settleContractsLoad(ticket, { kind: 'doc', doc: createDoc() });
    expect(store.getState().contracts).toEqual({ kind: 'unloaded' });
    // the old token stays foreign for the next load too
    const nextToken = store.getState().beginContractsLoad();

    expect(nextToken).toBeGreaterThan(ticket);
    store.getState().settleContractsLoad(ticket, { kind: 'doc', doc: createDoc() });
    expect(store.getState().contracts).toEqual({ kind: 'loading' });
    store.getState().settleContractsLoad(nextToken, { kind: 'absent', path: 'x' });
    expect(store.getState().contracts.kind).toBe('blocked');
  });

  it('K5.3 settle outside loading (twice with the same token) changes nothing', () => {
    const { store } = loaded();
    const schemaBefore = store.getState();

    schemaBefore.settleContractsLoad(1, {
      kind: 'doc',
      doc: { formatVersion: 1, schemaId: 'sch_1', edges: {} } as ContractsFile,
    });
    schemaBefore.settleContractsLoad(1, { kind: 'blocked', block: { code: 'io', path: 'p' } });
    expect(store.getState().contracts).toBe(schemaBefore.contracts);
    expect(store.getState().schema).toBe(schemaBefore.schema);
  });

  it('K5.4 absent with index sum > 0 -> blocked missing with expected and the given path (С-07); sum 0 -> ready empty', () => {
    const store = createEditorStore(buildSchema());
    const ticket = store.getState().beginContractsLoad();

    store
      .getState()
      .settleContractsLoad(ticket, { kind: 'absent', path: 'schemas/x.contracts.json' });
    expect(store.getState().contracts).toEqual({
      kind: 'blocked',
      block: { code: 'missing', path: 'schemas/x.contracts.json', expected: 6 },
    });
    const one = createEditorStore(buildSchema({ web: 1 }));
    const token = one.getState().beginContractsLoad();

    one.getState().settleContractsLoad(token, { kind: 'absent', path: 'p' });
    expect(one.getState().contracts).toMatchObject({
      kind: 'blocked',
      block: { code: 'missing', expected: 1 },
    });
    const none = createEditorStore(buildSchema({}));
    const emptyIndexToken = none.getState().beginContractsLoad();

    none.getState().settleContractsLoad(emptyIndexToken, { kind: 'absent', path: 'p' });
    const phase = none.getState().contracts;

    expect(phase.kind).toBe('ready');
    expect(phase.kind === 'ready' && phase.doc).toMatchObject({ schemaId: 'sch_1', edges: {} });
    expect(none.getState().isDirty).toBe(false);
  });

  it('K5.5 replaceSchema during loading retires the token', () => {
    const store = createEditorStore(buildSchema());
    const ticket = store.getState().beginContractsLoad();

    store.getState().replaceSchema(buildSchema());
    store.getState().settleContractsLoad(ticket, { kind: 'doc', doc: createDoc() });
    expect(store.getState().contracts).toEqual({ kind: 'unloaded' });
  });
});

describe('K6 criterion 6: settle drops orphans, reconciles, keeps revs/undo/dirty', () => {
  it('K6.1 an edge never in the session is dropped; edges removed or added-and-undone in the session are kept', () => {
    const clock = createClock();
    const store = createEditorStore(buildSchema(), { now: clock.now });

    ok(store, { type: 'removeEdges', ids: ['plain'] });
    ok(store, {
      type: 'addEdge',
      args: { id: 'fresh', type: 'http', from: 'order', to: 'billing' },
    });
    store.getState().undo(); // fresh gone, but seen in the session
    const schemaBefore = store.getState();
    const disk = createDoc();

    (disk.edges as Record<string, unknown[]>).ghost = [http('g1')];
    (disk.edges as Record<string, unknown[]>).fresh = [http('f1')];
    const ticket = schemaBefore.beginContractsLoad();

    schemaBefore.settleContractsLoad(ticket, { kind: 'doc', doc: disk });
    const afterSettle = store.getState();
    const doc = docOf(store);

    expect(Object.keys(doc.edges).sort()).toEqual(['fresh', 'in', 'out', 'pay', 'plain', 'web']);
    expect([
      afterSettle.schemaRevision,
      afterSettle.contractsRevision,
      afterSettle.canUndo,
      afterSettle.canRedo,
      afterSettle.hasUnsavedSchema,
      afterSettle.hasUnsavedContracts,
    ]).toEqual([
      schemaBefore.schemaRevision,
      schemaBefore.contractsRevision,
      schemaBefore.canUndo,
      schemaBefore.canRedo,
      schemaBefore.hasUnsavedSchema,
      false,
    ]);
    // undo the removal: the edge comes back with its index, the contracts doc is the same object
    store.getState().undo();
    expect(countOf(store.getState().schema, 'plain')).toBe(1);
    expect(docOf(store)).toBe(doc);
    store.getState().redo(); // re-add fresh
    expect(countOf(store.getState().schema, 'fresh')).toBe(0);
  });
});

describe('K7 criterion 7: releaseContracts', () => {
  it('K7.1 Gherkin: a contract step in history -> false and the document stays', () => {
    const { store } = loaded();

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/z'));
    store.getState().markSaved('contracts');
    const doc = docOf(store);

    expect(store.getState().releaseContracts()).toBe(false);
    expect(docOf(store)).toBe(doc);
  });

  it('K7.2 an undone contract step (redo-able) still holds the document', () => {
    const { store } = loaded();

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/z'));
    store.getState().undo();
    expect(store.getState().hasUnsavedContracts).toBe(false);
    expect(store.getState().releaseContracts()).toBe(false);
    store.getState().redo();
    expect(docOf(store).edges.web![0]).toMatchObject({ path: '/z' });
  });

  it('K7.3 no steps, clean -> true and unloaded; schema-only steps do not hold it', () => {
    const { store } = loaded();

    ok(store, { type: 'renameSchema', name: 'N' });
    expect(store.getState().releaseContracts()).toBe(true);
    expect(store.getState().contracts).toEqual({ kind: 'unloaded' });
    store.getState().undo();
    expect(store.getState().schema.name).toBe('Overview');
    expect(store.getState().releaseContracts()).toBe(true);
  });

  it('K7.4 contract step cut from redo by a new schema step: released only once saved/clean', () => {
    const { store, clock } = loaded();

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/z'));
    store.getState().markSaved('contracts');
    store.getState().undo(); // dirty against the saved /z
    clock.tick(5000);
    ok(store, { type: 'renameSchema', name: 'N' }); // cuts the redo
    expect(store.getState().hasUnsavedContracts).toBe(true);
    expect(store.getState().releaseContracts()).toBe(false);
    store.getState().markSaved('contracts');
    expect(store.getState().releaseContracts()).toBe(true);
  });

  it('K7.5 a contract step evicted by the history limit no longer holds a saved document; undo to the bottom does not throw', () => {
    const { store, clock } = loaded();

    ok(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/z'));
    store.getState().markSaved('contracts');

    for (let i = 0; i < 200; i += 1) {
      clock.tick(5000);
      ok(store, { type: 'moveNodes', moves: [{ id: 'order', x: i + 1, y: 0 }] });
    }

    expect(store.getState().releaseContracts()).toBe(true);
    expect(() => {
      while (store.getState().canUndo) {
        store.getState().undo();
      }
    }).not.toThrow();
  });
});

describe('K8 criterion 8: schema commands never touch the contracts document', () => {
  const SCHEMA: EditorCommand[] = [
    { type: 'addNode', args: { id: 'n2', type: 'service', name: 'N2', position: { x: 1, y: 1 } } },
    { type: 'updateNode', id: 'order', patch: { name: 'O2' } },
    { type: 'moveNodes', moves: [{ id: 'order', x: 5, y: 5 }] },
    { type: 'addEdge', args: { id: 'e9', type: 'http', from: 'pay', to: 'billing' } },
    { type: 'updateEdge', id: 'web', patch: { name: 'W' } },
    { type: 'setEdgeWaypoints', id: 'web', waypoints: [{ x: 3, y: 3 }] },
    { type: 'renameSchema', name: 'R' },
    { type: 'removeEdges', ids: ['web'] },
    { type: 'removeNodes', ids: ['orders'] },
    { type: 'removeSelection', nodes: ['pay'], edges: ['plain'] },
  ] as EditorCommand[];

  it.each(SCHEMA.map((command) => [command.type, command] as const))(
    'K8.1 %s keeps the document reference; undo restores the index',
    (_, command) => {
      const { store } = loaded();
      const doc = docOf(store);
      const schemaBefore = store.getState();

      ok(store, command);
      expect(docOf(store)).toBe(doc);
      expect(store.getState().contractsRevision).toBe(schemaBefore.contractsRevision);
      expect(store.getState().hasUnsavedContracts).toBe(false);
      store.getState().undo();
      expect(store.getState().schema).toEqual(schemaBefore.schema);
      expect(docOf(store)).toBe(doc);
    },
  );

  it('K8.2 removing an edge with contracts while unloaded, then loading, then undo: edge back with index', () => {
    const clock = createClock();
    const store = createEditorStore(buildSchema(), { now: clock.now });
    const before = store.getState().schema;

    ok(store, { type: 'removeEdges', ids: ['web'] });
    const ticket = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(ticket, { kind: 'doc', doc: createDoc() });
    const doc = docOf(store);

    expect(lengthOf(doc, 'web')).toBe(2);
    store.getState().undo();
    expect(store.getState().schema).toEqual(before);
    expect(docOf(store)).toBe(doc);
  });
});
