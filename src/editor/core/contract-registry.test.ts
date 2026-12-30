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

const addCommand = (id: string): EditorCommand => ({
  type: 'addContract',
  edgeId: 'web',
  contract: support.http(id),
});

describe('the registry of the contract commands is empty (the chunk of the contracts is not loaded)', () => {
  it('a contract command on a ready document is refused with a ModelError, nothing changes', () => {
    const { store: s } = support.readyStore();
    const before = s.getState();
    let result: ReturnType<typeof before.dispatch> | undefined;

    expect(() => (result = before.dispatch(addCommand('h3')))).not.toThrow();
    expect(result?.ok).toBe(false);

    if (result !== undefined && !result.ok) {
      expect(result.error.name).toBe('ModelError');
      expect(result.error.code).toBe('contracts_unavailable');
    }

    expect(s.getState().contracts).toBe(before.contracts);
    expect(s.getState().schema).toBe(before.schema);
    expect(s.getState().canUndo).toBe(false);
    expect(s.getState().hasUnsavedContracts).toBe(false);
  });

  it('outside ready the answer is the same as before: contracts_unavailable', () => {
    const s = store.createEditorStore(support.contractsSchema());
    const result = s.getState().dispatch(addCommand('h3'));

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.error.code).toBe('contracts_unavailable');
    }
  });

  it('loading the module of the commands (the contracts chunk does it) makes the same command work', async () => {
    const { store: s } = support.readyStore();

    expect(s.getState().dispatch(addCommand('h3')).ok).toBe(false);
    await import('./contract-commands');
    expect(s.getState().dispatch(addCommand('h3')).ok).toBe(true);
    expect(support.contractsOfEdge(s, 'web').map((c) => c['id'])).toEqual(['h1', 'h2', 'h3']);
    expect(s.getState().canUndo).toBe(true);
  });

  // FR-84, FR-88: the steps of the schema never reach the registry, in or out of the contracts view.
  describe.each([
    [
      'without the document of the contracts',
      () => store.createEditorStore(support.contractsSchema()),
    ],
    ['with the document held', () => support.readyStore().store],
  ])('removing an edge or a node that has contracts, %s', (_name, make) => {
    const send = (s: ReturnType<typeof make>, command: EditorCommand) => {
      const result = s.getState().dispatch(command);

      expect(result.ok).toBe(true);
    };

    const edgeIds = (s: ReturnType<typeof make>) => s.getState().schema.edges.map((e) => e.id);

    it('removes, undoes and redoes the edge with its index', () => {
      const s = make();

      send(s, { type: 'removeEdges', ids: ['web'] });
      expect(edgeIds(s)).not.toContain('web');
      s.getState().undo();
      expect(s.getState().schema.edges.find((e) => e.id === 'web')?.contractCount).toBe(2);
      s.getState().redo();
      expect(edgeIds(s)).not.toContain('web');
    });

    it('removes, undoes and redoes a node together with its edges', () => {
      const s = make();
      const before = edgeIds(s);

      send(s, { type: 'removeNodes', ids: ['billing'] });
      expect(edgeIds(s)).not.toContain('in');
      expect(edgeIds(s)).not.toContain('web');
      s.getState().undo();
      expect(edgeIds(s)).toEqual(before);
      s.getState().redo();
      expect(edgeIds(s)).not.toContain('in');
    });
  });
});
