import { describe, expect, it } from 'vitest';
import type { HistoryScope } from '@/common/types/editor/history';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { emptyContractsFile } from '@/model/contracts';
import { ModelError } from '@/model/ops';
import { createField } from '@/model/fixtures-contracts';
import { createEditorStore, isInScope, scopeOf } from './store';
import {
  contractsDoc,
  contractsOfEdge,
  contractsSchema,
  http,
  messageContract,
  readyDoc,
  readyStore,
  written,
} from './test-support';
import { send, run, setValue } from './testing/contract-store';

function scopeEdges(scope: HistoryScope | null): readonly string[] {
  if (scope === null || scope.kind !== 'contracts') {
    throw new Error('Not a scope of contracts');
  }

  return scope.edges;
}

interface ScopeCase {
  scope: HistoryScope | null;
  ids: string[];
  isExpected: boolean;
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

describe('contract commands: one history entry with the parts they change', () => {
  it.each(CASES.map((entry) => [entry.name, entry] as const))(
    '%s',
    (_name, { command, doc, isSchemaStep, scope }) => {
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
    },
  );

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

describe('the scope of a step', () => {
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
