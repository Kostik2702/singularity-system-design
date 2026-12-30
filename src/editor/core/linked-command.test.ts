import type { Patch } from 'immer';
import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { blankSchema } from '@/model/fixtures';
import { ModelError } from '@/model/ops';
import { mergePolicy } from './commands';
import { createEditorStore, isInScope, scopeOf } from './store';
import {
  createClock,
  contractsDoc,
  contractsOfEdge,
  contractsSchema,
  http,
  messageContract,
  readyDoc as readyDocOf,
  readyStore,
  written,
} from './test-support';

function reverse(id: string): EditorCommand {
  return { type: 'reverseEdge', id };
}

function send(store: EditorStore, command: EditorCommand) {
  return store.getState().dispatch(command);
}

function run(store: EditorStore, command: EditorCommand) {
  expect(send(store, command)).toEqual({ ok: true });
}

function refusal(store: EditorStore, command: EditorCommand): string {
  const result = send(store, command);

  if (result.ok) {
    throw new Error('The command was not refused');
  }

  expect(result.error).toBeInstanceOf(ModelError);

  return result.error.code;
}

function edgeOf(store: EditorStore, id: string) {
  return store.getState().schema.edges.find((edge) => edge.id === id)!;
}

/** The schema of `contractsSchema()` with an edge from a node to itself. */
function withLoop(): SchemaFile {
  const base = contractsSchema();

  return blankSchema({
    nodes: base.nodes,
    edges: [
      ...base.edges,
      { id: 'loop', type: 'http', from: { node: 'pay' }, to: { node: 'pay' } },
    ],
    layout: base.layout,
  });
}

describe('a reversal with records in the contracts (one step of both parts)', () => {
  it('turns the edge and the contracts in one history entry, one undo and one redo take both', () => {
    const { store } = readyStore();
    const before = written(store);

    run(store, reverse('in'));

    expect(edgeOf(store, 'in').from.node).toBe('billing');
    expect(edgeOf(store, 'in').to.node).toBe('orders');
    // a copy on the edge: the role against the swapped ends turns with them
    expect(contractsOfEdge(store, 'in')[0]).toMatchObject({
      direction: 'backward',
      responsibility: { from: 'billing' },
    });
    const after = written(store);

    expect(after.schema).not.toBe(before.schema);
    expect(after.contracts).not.toBe(before.contracts);

    store.getState().undo();
    expect(written(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    store.getState().redo();
    expect(written(store)).toEqual(after);
    expect(store.getState().canRedo).toBe(false);
  });

  it('is one entry: one undo is enough, and the second undo has nothing to take', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().undo();
    expect(store.getState()).toMatchObject({ canUndo: false, canRedo: true });
  });

  it('moves schemaRev and contractsRev together, and back with the undo', () => {
    const { store } = readyStore();
    const { schemaRevision, contractsRevision } = store.getState();

    run(store, reverse('in'));
    const moved = store.getState();

    expect(moved.schemaRevision).not.toBe(schemaRevision);
    expect(moved.contractsRevision).not.toBe(contractsRevision);
    store.getState().undo();
    expect(store.getState()).toMatchObject({
      schemaRevision,
      contractsRevision,
    });
  });

  it('publishes once', () => {
    const { store } = readyStore();
    let publications = 0;

    store.subscribe(() => {
      publications += 1;
    });

    run(store, reverse('in'));
    expect(publications).toBe(1);
  });

  it('both parts become dirty, the scope is a reversal of this edge, the index is not changed', () => {
    const { store } = readyStore();

    run(store, reverse('out'));
    expect(store.getState()).toMatchObject({
      hasUnsavedSchema: true,
      hasUnsavedContracts: true,
      undoScope: { kind: 'reversal', edges: ['out'] },
    });
    expect(edgeOf(store, 'out').contractCount).toBe(1);
  });

  it('the unsaved edits of the contracts of the edge join the same entry: undo takes the reversal only', () => {
    const { store } = readyStore();

    run(store, {
      type: 'setContractValue',
      edgeId: 'out',
      contractId: 'a',
      path: ['title'],
      value: 'Edited',
    });
    run(store, reverse('out'));
    store.getState().undo();
    expect(contractsOfEdge(store, 'out')[0]).toMatchObject({
      title: 'Edited',
      direction: 'forward',
    });
    expect(edgeOf(store, 'out').from.node).toBe('order');
  });

  it('a reversal after a reversal does not merge, and the double one returns both documents byte for byte', () => {
    const { store, clock } = readyStore();
    const before = written(store);

    run(store, reverse('in'));
    clock.advance(1);
    run(store, reverse('in'));
    expect(written(store)).toEqual(before);
    store.getState().undo();
    expect(edgeOf(store, 'in').from.node).toBe('billing');
    expect(store.getState().canUndo).toBe(true);
  });

  it('mergePolicy of the command is null, with or without options', () => {
    expect(mergePolicy(reverse('in'))).toBeNull();
    expect(mergePolicy(reverse('in'), { gesture: 'g', isFromKeyboard: true })).toBeNull();
  });

  it('a contract command after the reversal works over the reversed edge', () => {
    const { store } = readyStore();

    run(store, reverse('web'));
    run(store, { type: 'addContract', edgeId: 'web', contract: http('h3') });
    expect(edgeOf(store, 'web').contractCount).toBe(3);
    expect(contractsOfEdge(store, 'web')).toHaveLength(3);
  });
});

describe('a reversal of an edge with no records in the contracts (a step of the schema)', () => {
  it('is a step of the schema alone: scope schema, contracts untouched, no linked sign', () => {
    const { store } = readyStore();
    const doc = store.getState().contracts;
    const { contractsRevision } = store.getState();

    run(store, reverse('plain'));
    expect(edgeOf(store, 'plain').from.node).toBe('billing');
    expect(store.getState()).toMatchObject({
      undoScope: { kind: 'schema' },
      hasUnsavedSchema: true,
      hasUnsavedContracts: false,
      hasUnsavedLink: false,
      hasHalfSavedLink: false,
      contractsRevision,
    });
    expect(store.getState().contracts).toBe(doc);
    store.getState().undo();
    expect(edgeOf(store, 'plain').from.node).toBe('order');
  });

  it('does not hold the document: releaseContracts is allowed once the schema is saved', () => {
    const { store } = readyStore();

    run(store, reverse('plain'));
    expect(store.getState().releaseContracts()).toBe(true);
  });

  it('an edge with no index and no records, in a document that has others: the same, the others are untouched', () => {
    const { store } = readyStore();
    const doc = readyDocOf(store);

    run(store, reverse('pay'));
    expect(store.getState().undoScope).toEqual({ kind: 'schema' });
    expect(readyDocOf(store)).toBe(doc);
  });
});

describe('the phase of the contracts decides: the index is not believed', () => {
  const phases: [string, (store: EditorStore) => void][] = [
    ['unloaded', () => undefined],
    [
      'loading',
      (store) => {
        store.getState().beginContractsLoad();
      },
    ],
    [
      'blocked',
      (store) => {
        const token = store.getState().beginContractsLoad();

        store.getState().settleContractsLoad(token, {
          kind: 'blocked',
          block: { code: 'newer_version', path: 'a.contracts.json' },
        });
      },
    ],
  ];

  for (const [phase, enter] of phases) {
    for (const edgeId of ['in', 'plain']) {
      it(`${phase}, edge "${edgeId}" (index ${edgeId === 'plain' ? 0 : 1}): contracts_unavailable, nothing changes`, () => {
        const store = createEditorStore(contractsSchema(), { now: createClock().now });

        run(store, { type: 'renameSchema', name: 'R' });
        enter(store);
        const before = store.getState();

        expect(refusal(store, reverse(edgeId))).toBe('contracts_unavailable');
        const after = store.getState();

        expect(after.schema).toBe(before.schema);
        expect(after.contracts).toBe(before.contracts);
        expect(after).toMatchObject({
          canUndo: true,
          isDirty: true,
          schemaRevision: before.schemaRevision,
          contractsRevision: before.contractsRevision,
          undoScope: { kind: 'schema' },
        });
        store.getState().undo();
        expect(store.getState().canUndo).toBe(false);
      });
    }
  }

  it('a refusal does not touch a history that has steps: canUndo and the scope stay as they were', () => {
    const { store } = readyStore();

    run(store, { type: 'renameSchema', name: 'R' });
    const { undoScope } = store.getState();

    expect(refusal(store, reverse('nope'))).toBe('not_found');
    expect(store.getState()).toMatchObject({ canUndo: true, undoScope });
  });
});

describe('the errors of the model refuse the whole step', () => {
  it('loop_edge: nothing is applied', () => {
    const { store } = readyStore(contractsDoc(), withLoop());
    const before = store.getState();

    expect(refusal(store, reverse('loop'))).toBe('loop_edge');
    expect(store.getState().schema).toBe(before.schema);
    expect(store.getState().contracts).toBe(before.contracts);
    expect(store.getState().canUndo).toBe(false);
  });

  it('not_found: nothing is applied', () => {
    const { store } = readyStore();
    const before = store.getState();

    expect(refusal(store, reverse('nope'))).toBe('not_found');
    expect(store.getState().schema).toBe(before.schema);
    expect(store.getState().canUndo).toBe(false);
  });

  it('unknown_form on the edge: the schema half is not applied either, nothing is in the history', () => {
    const doc: ContractsFile = {
      ...contractsDoc(),
      edges: {
        ...contractsDoc().edges,
        in: [
          messageContract({
            id: 'b',
            name: 'M',
            direction: 'forward',
            extra: { channel: 'orders' },
          }),
          { id: 'z', form: 'telepathy' } as never,
        ],
      },
    };
    const { store } = readyStore(doc);
    const before = store.getState();

    expect(refusal(store, reverse('in'))).toBe('unknown_form');
    expect(store.getState().schema).toBe(before.schema);
    expect(store.getState().contracts).toBe(before.contracts);
    expect(store.getState()).toMatchObject({ canUndo: false, isDirty: false });
    expect(written(store).schema).toBe(written(readyStore(doc).store).schema);
  });
});

describe('scopes', () => {
  it('scopeOf: a reversal with contract patches, the schema without', () => {
    const patches: Patch[] = [
      { op: 'replace', path: ['edges', 'in', 0, 'direction'], value: 'backward' },
    ];

    expect(scopeOf(reverse('in'), patches)).toEqual({ kind: 'reversal', edges: ['in'] });
    expect(scopeOf(reverse('plain'), [])).toEqual({ kind: 'schema' });
  });

  it('scopeIn of a reversal is false for any edges: for its own edge, for the others, for a chain', () => {
    const scope = { kind: 'reversal', edges: ['in'] } as const;

    expect(isInScope(scope, ['in'])).toBe(false);
    expect(isInScope(scope, ['in', 'out'])).toBe(false);
    expect(isInScope(scope, ['out'])).toBe(false);
    expect(isInScope(scope, [])).toBe(false);
  });

  it('scopeIn stays true for a contracts step of the edge (the control of the reversal rule)', () => {
    expect(isInScope({ kind: 'contracts', edges: ['in'] }, ['in'])).toBe(true);
  });

  it('the undo scope of the store after a reversal, and the redo scope after the undo', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    expect(isInScope(store.getState().undoScope, ['in'])).toBe(false);
    store.getState().undo();
    expect(store.getState().redoScope).toEqual({ kind: 'reversal', edges: ['in'] });
    expect(isInScope(store.getState().redoScope, ['in'])).toBe(false);
  });
});

describe('releaseContracts', () => {
  it('refuses while the history has the step with the contracts part: after the step, the undo and the redo', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().markSaved('schema');
    store.getState().markSaved('contracts');
    expect(store.getState().releaseContracts()).toBe(false);
    store.getState().undo();
    store.getState().markSaved('contracts');
    expect(store.getState().releaseContracts()).toBe(false);
    expect(store.getState().contracts.kind).toBe('ready');
  });

  it('the undo of the step found the document: it is held', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    expect(store.getState().releaseContracts()).toBe(false);
    expect(() => store.getState().undo()).not.toThrow();
  });
});

describe('linkedUnsaved', () => {
  it('is false before a reversal and after a plain step of both documents', () => {
    const { store } = readyStore();

    expect(store.getState().hasUnsavedLink).toBe(false);
    run(store, { type: 'removeContract', edgeId: 'web', contractId: 'h1' });
    expect(store.getState().hasUnsavedLink).toBe(false);
  });

  it('is true after a reversal; false after both parts are saved', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    expect(store.getState().hasUnsavedLink).toBe(true);
    store.getState().markSaved('schema');
    expect(store.getState().hasUnsavedLink).toBe(true);
    store.getState().markSaved('contracts');
    expect(store.getState().hasUnsavedLink).toBe(false);
  });

  it('a later edit of the contracts that is not saved (a failed write) does not raise it and does not hold the schema', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().markSaved('contracts');
    store.getState().markSaved('schema');
    run(store, {
      type: 'setContractValue',
      edgeId: 'web',
      contractId: 'h1',
      path: ['title'],
      value: 'Edited',
    });
    expect(store.getState()).toMatchObject({ hasUnsavedContracts: true, hasUnsavedLink: false });
    run(store, { type: 'renameSchema', name: 'R' });
    expect(store.getState().hasUnsavedLink).toBe(false);
    store.getState().markSaved('schema');
    expect(store.getState().hasUnsavedLink).toBe(false);
  });

  it('the undo of the reversal to the saved state clears it; the redo raises it again', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().undo();
    expect(store.getState()).toMatchObject({ hasUnsavedLink: false, isDirty: false });
    store.getState().redo();
    expect(store.getState().hasUnsavedLink).toBe(true);
  });

  it('an undo past the saved reversal is a reversal between the saved and the current state', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().markSaved('schema');
    store.getState().markSaved('contracts');
    store.getState().undo();
    expect(store.getState().hasUnsavedLink).toBe(true);
    store.getState().markSaved('schema');
    store.getState().markSaved('contracts');
    expect(store.getState().hasUnsavedLink).toBe(false);
  });

  it('one part saved is enough to keep it while the other is not (either part raises it)', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().markSaved('contracts');
    expect(store.getState().hasUnsavedLink).toBe(true);
  });

  it('is false for a reversal of an edge with no records (the step of the schema)', () => {
    const { store } = readyStore();

    run(store, reverse('plain'));
    expect(store.getState().hasUnsavedLink).toBe(false);
  });

  it('two reversals between the saves: true even though the double one returns the documents', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    run(store, reverse('in'));
    expect(store.getState().hasUnsavedLink).toBe(true);
  });
});

describe('linkedHalfSaved', () => {
  it('is false before a reversal and right after it (nothing saved yet)', () => {
    const { store } = readyStore();

    expect(store.getState().hasHalfSavedLink).toBe(false);
    run(store, reverse('in'));
    expect(store.getState().hasHalfSavedLink).toBe(false);
  });

  it('the contracts saved and the schema not: true; the schema saved: false', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().markSaved('contracts');
    expect(store.getState().hasHalfSavedLink).toBe(true);
    store.getState().markSaved('schema');
    expect(store.getState().hasHalfSavedLink).toBe(false);
  });

  it('the schema saved and the contracts not: true too (either side, SSD-743); the contracts saved after it clear it', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().markSaved('schema');
    expect(store.getState().hasHalfSavedLink).toBe(true);
    store.getState().markSaved('contracts');
    expect(store.getState().hasHalfSavedLink).toBe(false);
  });

  it('the undo of the reversal and the save of both parts: false', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().markSaved('contracts');
    expect(store.getState().hasHalfSavedLink).toBe(true);
    store.getState().undo();
    expect(store.getState().hasHalfSavedLink).toBe(true);
    store.getState().markSaved('contracts');
    expect(store.getState().hasHalfSavedLink).toBe(false);
    store.getState().markSaved('schema');
    expect(store.getState().hasHalfSavedLink).toBe(false);
  });

  it('survives the undo and a new change that cuts the reversal off: the disk still holds it', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().markSaved('contracts');
    store.getState().undo();
    run(store, { type: 'renameSchema', name: 'R' });
    expect(store.getState().hasHalfSavedLink).toBe(true);
    store.getState().markSaved('contracts');
    expect(store.getState().hasHalfSavedLink).toBe(false);
  });

  it('is the state of the history, not of the session: a reversal saved on both parts earlier does not raise it', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().markSaved('schema');
    store.getState().markSaved('contracts');
    run(store, { type: 'renameSchema', name: 'R' });
    store.getState().markSaved('contracts');
    expect(store.getState().hasHalfSavedLink).toBe(false);
  });

  it('a second reversal after the saved first one: the contracts saved alone are half again', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().markSaved('schema');
    store.getState().markSaved('contracts');
    run(store, reverse('out'));
    store.getState().markSaved('contracts');
    expect(store.getState().hasHalfSavedLink).toBe(true);
    store.getState().markSaved('schema');
    expect(store.getState().hasHalfSavedLink).toBe(false);
  });

  it('replaceSchema forgets both signs', () => {
    const { store } = readyStore();

    run(store, reverse('in'));
    store.getState().markSaved('contracts');
    store.getState().replaceSchema(contractsSchema());
    expect(store.getState()).toMatchObject({ hasUnsavedLink: false, hasHalfSavedLink: false });
  });
});
