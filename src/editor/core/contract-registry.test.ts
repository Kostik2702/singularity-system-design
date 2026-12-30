import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';

// The setup file of vitest fills the registry of the contract commands in the module graph of every test file.
// Here the graph is loaded afresh, so that the registry is empty as it is in the first load of the app (NFR-07);
// classes of the two graphs differ, so the errors are judged by name and code.
type Support = typeof import('./test-support');
type Store = typeof import('./store');
let support: Support;
let store: Store;

beforeEach(async () => {
  vi.resetModules();
  support = await import('./test-support');
  store = await import('./store');
});

function addCommand(id: string): EditorCommand {
  return {
    type: 'addContract',
    edgeId: 'web',
    contract: support.http(id),
  };
}

describe('the registry of the contract commands is empty (the chunk of the contracts is not loaded)', () => {
  it('a contract command on a ready document is refused with a ModelError, nothing changes', () => {
    const { store: editorStore } = support.readyStore();
    const before = editorStore.getState();
    let result: ReturnType<typeof before.dispatch> | undefined;

    expect(() => {
      result = before.dispatch(addCommand('h3'));
    }).not.toThrow();
    expect(result?.ok).toBe(false);

    if (result !== undefined && !result.ok) {
      expect(result.error.name).toBe('ModelError');
      expect(result.error.code).toBe('contracts_unavailable');
    }

    expect(editorStore.getState().contracts).toBe(before.contracts);
    expect(editorStore.getState().schema).toBe(before.schema);
    expect(editorStore.getState().canUndo).toBe(false);
    expect(editorStore.getState().hasUnsavedContracts).toBe(false);
  });

  it('outside ready the answer is the same as before: contracts_unavailable', () => {
    const editorStore = store.createEditorStore(support.contractsSchema());
    const result = editorStore.getState().dispatch(addCommand('h3'));

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.error.code).toBe('contracts_unavailable');
    }
  });

  it('loading the module of the commands (the contracts chunk does it) makes the same command work', async () => {
    const { store: editorStore } = support.readyStore();

    expect(editorStore.getState().dispatch(addCommand('h3')).ok).toBe(false);
    await import('./contract-commands');
    expect(editorStore.getState().dispatch(addCommand('h3')).ok).toBe(true);
    expect(support.contractsOfEdge(editorStore, 'web').map((contract) => contract['id'])).toEqual([
      'h1',
      'h2',
      'h3',
    ]);
    expect(editorStore.getState().canUndo).toBe(true);
  });

  // FR-84, FR-88: the steps of the schema never reach the registry, in or out of the contracts view.
  describe.each([
    [
      'without the document of the contracts',
      () => store.createEditorStore(support.contractsSchema()),
    ],
    ['with the document held', () => support.readyStore().store],
  ])('removing an edge or a node that has contracts, %s', (_name, make) => {
    const send = (editorStore: ReturnType<typeof make>, command: EditorCommand) => {
      const result = editorStore.getState().dispatch(command);

      expect(result.ok).toBe(true);
    };

    const edgeIds = (editorStore: ReturnType<typeof make>) =>
      editorStore.getState().schema.edges.map((edge) => edge.id);

    it('removes, undoes and redoes the edge with its index', () => {
      const editorStore = make();

      send(editorStore, { type: 'removeEdges', ids: ['web'] });
      expect(edgeIds(editorStore)).not.toContain('web');
      editorStore.getState().undo();
      expect(
        editorStore.getState().schema.edges.find((edge) => edge.id === 'web')?.contractCount,
      ).toBe(2);
      editorStore.getState().redo();
      expect(edgeIds(editorStore)).not.toContain('web');
    });

    it('removes, undoes and redoes a node together with its edges', () => {
      const editorStore = make();
      const before = edgeIds(editorStore);

      send(editorStore, { type: 'removeNodes', ids: ['billing'] });
      expect(edgeIds(editorStore)).not.toContain('in');
      expect(edgeIds(editorStore)).not.toContain('web');
      editorStore.getState().undo();
      expect(edgeIds(editorStore)).toEqual(before);
      editorStore.getState().redo();
      expect(edgeIds(editorStore)).not.toContain('in');
    });
  });
});
