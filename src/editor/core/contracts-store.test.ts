import { describe, expect, it, vi } from 'vitest';
import type { HistoryScope } from '@/common/types/editor/history';
import type { PersistableStore } from '@/common/types/editor/persistable-store';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { abcSchema, blankSchema } from '@/model/fixtures';
import { emptyContractsFile } from '@/model/contracts';
import { ModelError } from '@/model/ops';
import type { ContractAddress } from '@/common/types/editor/contract-commands';
import { createField } from '@/model/fixtures-contracts';
import { HISTORY_LIMIT, MERGE_WINDOW_MS, createEditorStore, isInScope, scopeOf } from './store';
import {
  createClock,
  contractsDoc,
  contractsOfEdge,
  contractsSchema,
  http,
  messageContract,
  readyDoc,
  readyStore,
  written,
} from './test-support';

function scopeEdges(scope: HistoryScope | null): readonly string[] {
  if (scope === null || scope.kind !== 'contracts') {
    throw new Error('Not a scope of contracts');
  }

  return scope.edges;
}

function send(store: EditorStore, command: EditorCommand) {
  return store.getState().dispatch(command);
}

function run(store: EditorStore, command: EditorCommand) {
  expect(send(store, command)).toEqual({ ok: true });
}

interface ScopeCase {
  scope: HistoryScope | null;
  ids: string[];
  isExpected: boolean;
}

function setValue(
  { edgeId, contractId }: ContractAddress,
  path: ContractPath,
  value: unknown,
): EditorCommand {
  return { type: 'setContractValue', edgeId, contractId, path, value };
}

/** Exactly one entry: one undo returns both documents, the next one has nothing to undo. */
function expectSingleHistoryEntry(
  store: EditorStore,
  before: ReturnType<typeof written>,
  after: ReturnType<typeof written>,
) {
  store.getState().undo();
  expect(store.getState().canUndo).toBe(false);
  expect(written(store)).toEqual(before);
  expect(store.getState()).toMatchObject({ hasUnsavedSchema: false, hasUnsavedContracts: false });
  store.getState().redo();
  expect(written(store)).toEqual(after);
}

/** A document in which `in` carries a message with nothing of its own: `joinQueueMessage` has something to do. */
function joinable(): ContractsFile {
  return {
    ...emptyContractsFile('sch_1'),
    edges: {
      out: [
        messageContract({
          id: 'a',
          name: 'M',
          direction: 'forward',
          extra: { channel: 'c', title: 'T', payload: [createField('p1')] },
        }),
      ],
      in: [messageContract({ id: 'b', name: 'M', direction: 'forward', extra: { channel: 'c' } })],
      web: [http('h1', { title: 'List' }), http('h2', { title: 'Get' })],
    },
  };
}

interface Case {
  name: string;
  command: EditorCommand;
  doc?: ContractsFile;
  /** Does the number of contracts of an edge change, so that the index of the schema is a part of the step? */
  isSchemaStep: boolean;
  scope: string[];
}

const CASES: Case[] = [
  {
    name: 'addContract',
    command: { type: 'addContract', edgeId: 'web', contract: http('h3', { title: 'New' }) },
    isSchemaStep: true,
    scope: ['web'],
  },
  {
    name: 'setContractValue',
    command: setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'Renamed'),
    isSchemaStep: false,
    scope: ['web'],
  },
  {
    name: 'removeContract',
    command: { type: 'removeContract', edgeId: 'web', contractId: 'h1' },
    isSchemaStep: true,
    scope: ['web'],
  },
  {
    name: 'duplicateContract',
    command: {
      type: 'duplicateContract',
      edgeId: 'web',
      contractId: 'h1',
      newId: 'h1-copy',
      titleSuffix: '(copy)',
      queueNameSuffix: 'Copy',
    },
    isSchemaStep: true,
    scope: ['web'],
  },
  {
    name: 'moveContract',
    command: { type: 'moveContract', edgeId: 'web', contractId: 'h1', to: 1 },
    isSchemaStep: false,
    scope: ['web'],
  },
  {
    name: 'addContractPart (the message of a queue: the copies of the other edges are in the scope)',
    command: {
      type: 'addContractPart',
      edgeId: 'out',
      contractId: 'a',
      path: ['payload'],
      part: createField('p3'),
    },
    isSchemaStep: false,
    scope: ['out', 'in'],
  },
  {
    name: 'removeContractPart',
    command: {
      type: 'removeContractPart',
      edgeId: 'in',
      contractId: 'b',
      path: ['payload'],
      partId: 'p1',
    },
    isSchemaStep: false,
    scope: ['in', 'out'],
  },
  {
    name: 'moveContractPart',
    command: {
      type: 'moveContractPart',
      edgeId: 'out',
      contractId: 'a',
      path: ['payload'],
      partId: 'p2',
      to: 0,
    },
    isSchemaStep: false,
    scope: ['out', 'in'],
  },
  {
    name: 'joinQueueMessage',
    doc: joinable(),
    command: { type: 'joinQueueMessage', edgeId: 'in', contractId: 'b' },
    isSchemaStep: false,
    scope: ['in'],
  },
  {
    name: 'attachQueueMessage (an edge that had no contracts gets the index)',
    command: {
      type: 'attachQueueMessage',
      edgeId: 'pay',
      newId: 'n',
      source: { edgeId: 'out', contractId: 'a' },
      role: 'publishes',
    },
    isSchemaStep: true,
    scope: ['pay'],
  },
];

describe('contract commands: one history entry with the parts they change (criterion 1)', () => {
  it.each(CASES)('$name', ({ command, doc, isSchemaStep, scope }) => {
    const { store } = readyStore(doc ?? contractsDoc());
    const before = written(store);
    const revs = [store.getState().schemaRevision, store.getState().contractsRevision];

    run(store, command);
    const after = written(store);
    const state = store.getState();

    expect(state.contractsRevision).not.toBe(revs[1]);
    expect(state.schemaRevision !== revs[0]).toBe(isSchemaStep);
    expect(after.contracts).not.toBe(before.contracts);
    expect(after.schema !== before.schema).toBe(isSchemaStep);
    expect(state.hasUnsavedContracts).toBe(true);
    expect(state.hasUnsavedSchema).toBe(isSchemaStep);
    expect(state.isDirty).toBe(true);
    expect(state.undoScope?.kind).toBe('contracts');
    expect([...scopeEdges(state.undoScope)].sort()).toEqual([...scope].sort());
    expectSingleHistoryEntry(store, before, after);
  });

  it('the index of the schema follows the document: add, remove, the last contract of an edge', () => {
    const { store } = readyStore();
    const count = (id: string) =>
      store.getState().schema.edges.find((edge) => edge.id === id)?.contractCount;

    run(store, { type: 'addContract', edgeId: 'web', contract: http('h3') });
    expect(count('web')).toBe(3);
    run(store, { type: 'removeContract', edgeId: 'in', contractId: 'b' });
    expect(count('in')).toBeUndefined();
    expect(readyDoc(store).edges).not.toHaveProperty('in');
    store.getState().undo();
    expect(count('in')).toBe(1);
    expect(contractsOfEdge(store, 'in')).toHaveLength(1);
  });

  it('a rejected command (a contract that is not there) leaves the store as it was and records nothing', () => {
    const { store } = readyStore();
    const state = store.getState();
    const result = send(store, { type: 'removeContract', edgeId: 'web', contractId: 'nope' });

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.error).toBeInstanceOf(ModelError);
      expect(result.error.code).toBe('contract_not_found');
    }

    expect(store.getState()).toBe(state);
    expect(store.getState().canUndo).toBe(false);
  });

  it('a command that changes nothing (the same text) is not a step and not unsaved', () => {
    const { store } = readyStore();
    const state = store.getState();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'List'));
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().hasUnsavedContracts).toBe(false);
    expect(store.getState().contracts).toBe(state.contracts);
  });
});

describe('contract commands are refused while the document is not ready', () => {
  const command: EditorCommand = { type: 'addContract', edgeId: 'web', contract: http('h3') };

  function refused(store: EditorStore) {
    const state = store.getState();
    const result = send(store, command);

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.error.code).toBe('contracts_unavailable');
    }

    expect(store.getState().schema).toBe(state.schema);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().isDirty).toBe(false);
  }

  it('unloaded', () => {
    refused(createEditorStore(contractsSchema()));
  });

  it('loading', () => {
    const store = createEditorStore(contractsSchema());

    store.getState().beginContractsLoad();
    refused(store);
  });

  it('blocked', () => {
    const store = createEditorStore(contractsSchema());
    const token = store.getState().beginContractsLoad();

    store
      .getState()
      .settleContractsLoad(token, { kind: 'blocked', block: { code: 'corrupt', path: 'a' } });
    refused(store);
  });

  it('released', () => {
    const { store } = readyStore();

    expect(store.getState().releaseContracts()).toBe(true);
    refused(store);
  });
});

describe('isDirtyPart by part (criterion 2)', () => {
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

describe('the scope of a step (criterion 3)', () => {
  const contracts = (...edges: string[]): HistoryScope => ({ kind: 'contracts', edges });
  const SCHEMA: HistoryScope = { kind: 'schema' };

  it.each<[string, ScopeCase]>([
    ['no step', { scope: null, ids: ['e1'], isExpected: false }],
    ['a schema step, any edges', { scope: SCHEMA, ids: ['e1'], isExpected: false }],
    ['a schema step, no edges', { scope: SCHEMA, ids: [], isExpected: false }],
    [
      'an edge of the selection is in the scope',
      { scope: contracts('e1'), ids: ['e1'], isExpected: true },
    ],
    ['another edge', { scope: contracts('e1'), ids: ['e2'], isExpected: false }],
    [
      'the scope has several edges, one of them is selected',
      { scope: contracts('e1', 'e2'), ids: ['e2'], isExpected: true },
    ],
    [
      'a chain: any of its two edges',
      { scope: contracts('e2'), ids: ['e1', 'e2'], isExpected: true },
    ],
    [
      'a chain: none of its two edges',
      { scope: contracts('e3'), ids: ['e1', 'e2'], isExpected: false },
    ],
    ['nothing selected', { scope: contracts('e1'), ids: [], isExpected: false }],
  ])('scopeIn: %s', (_name, { scope, ids, isExpected }) => {
    expect(isInScope(scope, ids)).toBe(isExpected);
  });

  it('scopeOf: a schema command is the schema, whatever the patches', () => {
    const rename: EditorCommand = { type: 'renameSchema', name: 'N' };

    expect(scopeOf(rename, [])).toEqual(SCHEMA);
    expect(scopeOf(rename, [{ op: 'replace', path: ['edges', 'e1', 0], value: 1 }])).toEqual(
      SCHEMA,
    );
  });

  it('scopeOf: a contract command is the edges of the patches, each once, deep paths included', () => {
    const command = setValue({ edgeId: 'e1', contractId: 'a' }, ['title'], 'T');

    expect(
      scopeOf(command, [
        { op: 'replace', path: ['edges', 'e1', 0, 'title'], value: 'T' },
        { op: 'replace', path: ['edges', 'e2', 1, 'payload', 0, 'name'], value: 'T' },
        { op: 'add', path: ['edges', 'e1', 1], value: {} },
        { op: 'remove', path: ['edges', 'e3'] },
      ]),
    ).toEqual(contracts('e1', 'e2', 'e3'));
  });

  it('scopeOf: a patch outside the records of edges names no edge', () => {
    const command = setValue({ edgeId: 'e1', contractId: 'a' }, ['title'], 'T');

    expect(scopeOf(command, [{ op: 'replace', path: ['schemaId'], value: 'x' }])).toEqual(
      contracts(),
    );
  });

  it('a schema command in the store gives the scope of the schema; the contracts view cannot undo it (Gherkin)', () => {
    const { store } = readyStore();

    run(store, setValue({ edgeId: 'web', contractId: 'h1' }, ['title'], 'X'));
    run(store, { type: 'moveNodes', moves: [{ id: 'order', x: 5, y: 5 }] });
    expect(store.getState().undoScope).toEqual({ kind: 'schema' });
    expect(isInScope(store.getState().undoScope, ['web'])).toBe(false);
    store.getState().undo();
    expect(store.getState().undoScope).toEqual(contracts('web'));
    expect(store.getState().redoScope).toEqual({ kind: 'schema' });
    expect(isInScope(store.getState().undoScope, ['web'])).toBe(true);
    expect(isInScope(store.getState().undoScope, ['in', 'out'])).toBe(false);
  });

  it('a step of a queue message edited on one edge has the edges of the group in the scope', () => {
    const { store } = readyStore();

    run(store, setValue({ edgeId: 'out', contractId: 'a' }, ['description'], 'new text'));
    expect([...scopeEdges(store.getState().undoScope)].sort()).toEqual(['in', 'out']);
    expect(contractsOfEdge(store, 'in')[0]!['description']).toBe('new text');
    expect(contractsOfEdge(store, 'elsewhere')[0]!['description']).toBe('d');
    expect(isInScope(store.getState().undoScope, ['in'])).toBe(true);
    expect(isInScope(store.getState().undoScope, ['elsewhere'])).toBe(false);
  });

  it('undoScope and redoScope stay null on a store without steps', () => {
    const store = createEditorStore(contractsSchema());

    expect([store.getState().undoScope, store.getState().redoScope]).toEqual([null, null]);
  });
});

describe('typing into a field (criterion 4)', () => {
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

describe('the phases of the contracts (criterion 5)', () => {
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

  it('settleContractsLoad outside loading changes nothing (С-22)', () => {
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

  it('absent while the index promises contracts: blocked missing with the sum of the index (С-07)', () => {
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

describe('the settle of a load changes nothing in the history (criterion 6; С-10, С-18)', () => {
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

describe('releaseContracts (criterion 7)', () => {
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

describe('the schema commands leave the contracts alone (criterion 8; С-11)', () => {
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

  it('a removed edge with contracts: the document stays, the undo brings the edge back with its index (FR-89, FR-90)', () => {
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

describe('the index after an undo or a redo while the document is held (С-18)', () => {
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

describe('a step of the contracts that cannot be applied is not skipped silently (S4)', () => {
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

describe('the reversal of an edge needs the chunk of the contracts too (NFR-07)', () => {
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

  it('a reversal in the history does not make the schema commands touch the contracts (CT-07 control)', () => {
    const { store } = readyStore();

    run(store, { type: 'reverseEdge', id: 'in' });
    const doc = readyDoc(store);

    run(store, { type: 'renameSchema', name: 'R' });
    expect(readyDoc(store)).toBe(doc);
  });
});
