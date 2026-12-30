import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';
import type { LeftColumnProps } from '@/common/types/features/editor/screen/left-column';
import type { Session } from '@/common/types/features/editor/session/project-session';
import type { StatusBarProps } from '@/common/types/features/editor/status-bar';
import type { TopBarProps } from '@/common/types/features/editor/top-bar';
import type { ExportDialogProps } from '@/common/types/features/export/export-dialog';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorSelection } from '@/common/types/editor/editor-selection';
import { createEditorStore } from '@/editor';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ignoreCall } from '@/features/editor/test-support';
import { SessionView } from './session-view';

// What each part of the screen was last given, and how often it was drawn.
const seen = {
  topBar: 0,
  leftColumn: 0,
  statusBar: 0,
  exportDialog: 0,
  inspector: 0,
  props: {} as {
    topBar?: TopBarProps;
    leftColumn?: LeftColumnProps;
    statusBar?: StatusBarProps;
    exportDialog?: ExportDialogProps;
  },
};

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  return { ...original, Canvas: () => <div data-testid="canvas" /> };
});

vi.mock('@/features/editor/top-bar', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/features/editor/top-bar')>();

  return {
    ...original,
    TopBar: (props: TopBarProps) => {
      seen.topBar++;
      seen.props.topBar = props;

      return original.TopBar(props);
    },
  };
});

vi.mock('./left-column', async (importOriginal) => {
  const original = await importOriginal<typeof import('./left-column')>();

  return {
    ...original,
    LeftColumn: (props: LeftColumnProps) => {
      seen.leftColumn++;
      seen.props.leftColumn = props;

      return original.LeftColumn(props);
    },
  };
});

vi.mock('@/features/editor/status-bar', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/features/editor/status-bar')>();

  return {
    ...original,
    StatusBar: (props: StatusBarProps) => {
      seen.statusBar++;
      seen.props.statusBar = props;

      return original.StatusBar(props);
    },
  };
});

vi.mock('@/features/editor/inspector', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/features/editor/inspector')>();

  return {
    ...original,
    Inspector: (props: Parameters<typeof original.Inspector>[0]) => {
      seen.inspector++;

      return original.Inspector(props);
    },
  };
});

vi.mock('@/features/export', () => ({
  ExportDialog: (props: ExportDialogProps) => {
    seen.exportDialog++;
    seen.props.exportDialog = props;

    return null;
  },
}));

beforeAll(() => initI18n('en'));

const openSettings = vi.fn();
const appContext = fakeAppContext({ openSettings });

afterEach(cleanup);

async function setup() {
  const storage = new MemoryStorage();
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  const withSchema = await createSchema({ adapter: storage, project: created.value }, 'Overview');

  if (!withSchema.ok) {
    throw new Error('setup');
  }

  const project: Project = withSchema.value.project;
  const schemaId = project.manifest.schemas[0]?.id ?? '';
  const schema: SchemaFile = {
    formatVersion: 1,
    id: schemaId,
    kind: 'architecture',
    name: 'Overview',
    nodes: [
      { id: 'a', type: 'service', name: 'A' },
      { id: 'b', type: 'client', name: 'B' },
    ],
    edges: [{ id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
    layout: { nodes: { a: { x: 0, y: 0 }, b: { x: 240, y: 0 } }, edges: { e: { waypoints: [] } } },
  };
  const store = createEditorStore(schema);
  const session: Session = {
    key: 1,
    schemaId,
    store,
    persistence: {
      status: 'saved',
      lastError: null,
      save: async () => {},
      flush: async () => {},
      hasUnsavedChanges: () => false,
      subscribe: () => () => {},
      dispose: () => {},
      close: async () => {},
    } as unknown as Session['persistence'],
    contracts: {
      enter: async () => {},
      leave: () => {},
      retry: async () => {},
      startOver: async () => null,
      readForExport: async () => ({ ok: true, value: null }),
      withContracts: async () => null,
    },
  };
  const model = {
    project,
    session,
    isLoading: false,
    isBusy: false,
    notice: null,
    report: () => {},
    select: () => {},
    create: () => {},
    rename: () => {},
    remove: () => {},
    leave: () => {},
  } as unknown as EditorSession;

  render(
    <AppContextProvider value={appContext}>
      <SessionView model={model} session={session} isAutosaveOn onToggleAutosave={ignoreCall} />
    </AppContextProvider>,
  );

  return store;
}

function counts() {
  return { ...seen };
}

/** The code of the export window comes with its first opening; only then is there a window that could be drawn. */
async function exportOpenedOnce() {
  act(() => seen.props.topBar?.onExport?.());
  await waitFor(() => expect(seen.props.exportDialog?.open).toBe(true));
  act(() => seen.props.exportDialog?.onClose());
}

describe('SessionView: entry to the settings', () => {
  it('the top bar gets onOpenSettings, and calling it opens the settings of the app context', async () => {
    openSettings.mockClear();
    await setup();
    const onOpenSettings = seen.props.topBar?.onOpenSettings;

    expect(onOpenSettings).toBeTypeOf('function');
    onOpenSettings?.();
    expect(openSettings).toHaveBeenCalledTimes(1);
  });
});

describe('SessionView: what follows an edit of the schema', () => {
  it('a move of a node draws none of the inspector, the bars, the palette and the dialog', async () => {
    const store = await setup();

    // The first edit of all turns undo on, which the top bar shows
    act(() => {
      store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 10, y: 10 }] });
    });

    await exportOpenedOnce();
    const before = counts();

    expect(before.inspector).toBeGreaterThan(0);

    act(() => {
      store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 20, y: 20 }] });
    });

    const after = counts();

    expect(after.inspector).toBe(before.inspector);
    expect(after.topBar).toBe(before.topBar);
    expect(after.leftColumn).toBe(before.leftColumn);
    expect(after.statusBar).toBe(before.statusBar);
    expect(after.exportDialog).toBe(before.exportDialog);
  });

  it('a change of the selection draws the inspector only', async () => {
    const store = await setup();

    await exportOpenedOnce();
    const before = counts();

    act(() => store.getState().select({ nodes: ['a'], edges: [] }));

    const after = counts();

    expect(after.inspector).toBeGreaterThan(before.inspector);
    expect(after.topBar).toBe(before.topBar);
    expect(after.statusBar).toBe(before.statusBar);
    expect(after.exportDialog).toBe(before.exportDialog);
  });

  it('a new node shows in the counts of the status bar, and the first edit makes undo available', async () => {
    const store = await setup();

    expect(seen.props.statusBar).toMatchObject({ nodeCount: 2, edgeCount: 1 });
    expect(seen.props.topBar?.canUndo).toBe(false);

    act(() => {
      store.getState().dispatch({
        type: 'addNode',
        args: { id: 'c', type: 'cache', name: 'C', position: { x: 0, y: 200 } },
      });
    });

    expect(seen.props.statusBar).toMatchObject({ nodeCount: 3, edgeCount: 1 });
    expect(seen.props.topBar?.canUndo).toBe(true);
  });

  it('the export dialog holds the schema as it is now while it is open, and is not drawn again when closed', async () => {
    const store = await setup();
    const move = (x: number) =>
      act(() => {
        store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x, y: x }] });
      });

    // The first edit of all turns undo on, which the top bar shows: after it only the dialog is left to follow a move
    move(10);
    act(() => seen.props.topBar?.onExport?.());
    await waitFor(() => expect(seen.props.exportDialog?.open).toBe(true));
    const openDraws = seen.exportDialog;

    move(20);

    expect(seen.exportDialog).toBeGreaterThan(openDraws);
    expect(seen.props.exportDialog?.schema.layout.nodes.a).toEqual({ x: 20, y: 20 });

    act(() => seen.props.exportDialog?.onClose());
    const closedDraws = seen.exportDialog;

    move(50);
    expect(seen.exportDialog).toBe(closedDraws);

    act(() => seen.props.topBar?.onExport?.());
    expect(seen.props.exportDialog?.schema.layout.nodes.a).toEqual({ x: 50, y: 50 });
  });

  it('a node added from the palette is placed by the schema of that moment, also through an old handler', async () => {
    const store = await setup();
    const onAdd = seen.props.leftColumn?.onAdd;

    if (onAdd === undefined) {
      throw new Error('no palette');
    }

    act(() => onAdd('service'));
    act(() => onAdd('service'));

    const { nodes, layout } = store.getState().schema;

    expect(nodes).toHaveLength(4);
    const positions = nodes.slice(2).map((node) => layout.nodes[node.id]);

    expect(positions[0]).toBeDefined();
    expect(positions[1]).not.toEqual(positions[0]);
  });
});

describe('SessionView: delete from the inspector', () => {
  it('a node and its edge go with one removeNodes: one undo brings both back', async () => {
    const store = await setup();

    act(() => store.getState().select({ nodes: ['a'], edges: ['e'] }));

    fireEvent.click(screen.getByTestId('inspector-delete'));

    const { schema } = store.getState();

    expect(schema.nodes.map((node) => node.id)).toEqual(['b']);
    expect(schema.edges).toEqual([]);
    act(() => store.getState().undo());
    expect(store.getState().schema.nodes.map((node) => node.id)).toEqual(['a', 'b']);
    expect(store.getState().schema.edges.map((edge) => edge.id)).toEqual(['e']);
    expect(store.getState().canUndo).toBe(false);
  });

  it('a lone edge goes with removeEdges and leaves the nodes', async () => {
    const store = await setup();

    act(() => store.getState().select({ nodes: [], edges: ['e'] }));

    fireEvent.click(screen.getByTestId('inspector-delete'));

    expect(store.getState().schema.nodes).toHaveLength(2);
    expect(store.getState().schema.edges).toEqual([]);
  });
});

describe('SessionView: reset of the bends from the inspector', () => {
  const bends = () => store0().getState().schema.layout.edges.e?.waypoints;
  let current: Awaited<ReturnType<typeof setup>>;
  const store0 = () => current;

  it('the button of the screen resets in one step, undo brings the bends back', async () => {
    current = await setup();
    const store = current;

    act(() => {
      store.getState().dispatch({ type: 'setEdgeWaypoints', id: 'e', waypoints: [{ x: 5, y: 5 }] });
      store.getState().select({ nodes: [], edges: ['e'] });
    });

    fireEvent.click(screen.getByTestId('inspector-reset-bends'));
    expect(bends()).toEqual([]);
    expect(screen.queryByTestId('inspector-reset-bends')).toBeNull();

    act(() => store.getState().undo());
    expect(bends()).toEqual([{ x: 5, y: 5 }]);
    expect(screen.getByTestId('inspector-reset-bends')).toBeTruthy();
  });

  it('a link without bends has no button', async () => {
    current = await setup();
    act(() => current.getState().select({ nodes: [], edges: ['e'] }));
    expect(screen.queryByTestId('inspector-reset-bends')).toBeNull();
  });
});

describe('SessionView: keys of the sheet', () => {
  const press = (init: KeyboardEventInit, target: Element = document.body) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

    act(() => {
      target.dispatchEvent(event);
    });

    return event;
  };

  it('Ctrl+A selects every node and edge and cancels the selection of the text', async () => {
    const store = await setup();
    const event = press({ key: 'a', ctrlKey: true });

    expect(store.getState().selection).toEqual({ nodes: ['a', 'b'], edges: ['e'] });
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByTestId('inspector-count').textContent).toMatch(/2/);
  });

  it('Cmd+A on a layout with other letters selects by the physical key', async () => {
    const store = await setup();

    press({ key: 'ф', code: 'KeyA', metaKey: true });
    expect(store.getState().selection).toEqual({ nodes: ['a', 'b'], edges: ['e'] });
  });

  it('Ctrl+A in the name field of the inspector leaves the selection and the text to the field', async () => {
    const store = await setup();

    act(() => store.getState().select({ nodes: ['a'], edges: [] }));
    const field = screen.getByTestId('inspector-name');
    const event = press({ key: 'a', ctrlKey: true }, field);

    expect(store.getState().selection).toEqual({ nodes: ['a'], edges: [] });
    expect(event.defaultPrevented).toBe(false);
  });

  it('Ctrl+A under an open dialog leaves the selection alone', async () => {
    const store = await setup();
    const dialog = document.createElement('div');

    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);

    try {
      press({ key: 'a', ctrlKey: true });
      expect(store.getState().selection).toEqual({ nodes: [], edges: [] });
    } finally {
      dialog.remove();
    }
  });

  it('Ctrl+Y redoes what Ctrl+Z took back', async () => {
    const store = await setup();

    act(() => {
      store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 30, y: 30 }] });
    });

    press({ key: 'z', ctrlKey: true });
    expect(store.getState().schema.layout.nodes.a).toEqual({ x: 0, y: 0 });
    press({ key: 'y', ctrlKey: true });
    expect(store.getState().schema.layout.nodes.a).toEqual({ x: 30, y: 30 });
  });

  it.each([
    ['zoom in', { key: '=', code: 'Equal', ctrlKey: true }],
    ['zoom out', { key: '-', code: 'Minus', metaKey: true }],
    ['100%', { key: '0', code: 'Digit0', ctrlKey: true }],
    ['fit', { key: '!', code: 'Digit1', shiftKey: true }],
  ])('the key of %s does not reach the page’s own zoom', async (_name, init) => {
    await setup();
    expect(press(init).defaultPrevented).toBe(true);
  });

  it('the zoom buttons are on in the middle of the range', async () => {
    await setup();
    expect(seen.props.statusBar).toMatchObject({ canZoomIn: true, canZoomOut: true });
  });
});

describe('SessionView: what draws the inspector', () => {
  /** Opens the editor with a, b, e (a to b) and, apart from them, c, d and f (c to d), a selection on top. */
  async function open(selection: EditorSelection) {
    const store = await setup();
    const send = (command: EditorCommand) =>
      act(() => {
        store.getState().dispatch(command);
      });
    const addNode = (id: string, name: string, y: number) =>
      send({ type: 'addNode', args: { id, type: 'cache', name, position: { x: 0, y } } });

    addNode('c', 'C', 200);
    addNode('d', 'D', 400);
    send({ type: 'addEdge', args: { id: 'f', type: 'http', from: 'c', to: 'd' } });
    act(() => store.getState().select(selection));

    return { store, send, addNode };
  }

  const node = (id: string): EditorSelection => ({ nodes: [id], edges: [] });
  const edge = (id: string): EditorSelection => ({ nodes: [], edges: [id] });
  const panel = () => screen.getByTestId('inspector');

  /** Runs the edit and tells whether the inspector was drawn by it. */
  const draws = (edit: () => void) => {
    const before = seen.inspector;

    edit();

    return seen.inspector > before;
  };

  describe('is not drawn again by an edit that is not about the selection', () => {
    it('a move of a node that is not selected', async () => {
      const { send } = await open(node('a'));

      expect(draws(() => send({ type: 'moveNodes', moves: [{ id: 'c', x: 30, y: 30 }] }))).toBe(
        false,
      );
    });

    it('a move of the selected node: the inspector shows no position', async () => {
      const { send } = await open(node('a'));

      expect(draws(() => send({ type: 'moveNodes', moves: [{ id: 'a', x: 30, y: 30 }] }))).toBe(
        false,
      );
    });

    it('a rename of a node that is not selected and not linked to the selected one', async () => {
      const { send } = await open(node('a'));

      expect(draws(() => send({ type: 'updateNode', id: 'c', patch: { name: 'C2' } }))).toBe(false);
    });

    it('a new node and a new edge that do not touch the selected node', async () => {
      const { send, addNode } = await open(node('a'));

      expect(draws(() => addNode('g', 'G', 600))).toBe(false);
      expect(
        draws(() => send({ type: 'addEdge', args: { id: 'h', type: 'http', from: 'g', to: 'c' } })),
      ).toBe(false);
    });

    it('a removal of a node and of an edge that do not touch the selected node', async () => {
      const { send } = await open(node('a'));

      expect(draws(() => send({ type: 'removeEdges', ids: ['f'] }))).toBe(false);
      expect(draws(() => send({ type: 'removeNodes', ids: ['d'] }))).toBe(false);
    });

    it('a change of the neighbour that the inspector does not show: its description', async () => {
      const { send } = await open(node('a'));

      expect(draws(() => send({ type: 'updateNode', id: 'b', patch: { description: 'x' } }))).toBe(
        false,
      );
    });

    it('a move of a node and a rename of a stranger while a link is selected', async () => {
      const { send } = await open(edge('e'));

      expect(draws(() => send({ type: 'moveNodes', moves: [{ id: 'a', x: 30, y: 30 }] }))).toBe(
        false,
      );
      expect(draws(() => send({ type: 'updateNode', id: 'c', patch: { name: 'C2' } }))).toBe(false);
      expect(draws(() => send({ type: 'updateEdge', id: 'f', patch: { name: 'F' } }))).toBe(false);
    });

    it('any edit of the sheet while nothing is selected', async () => {
      const { send } = await open({ nodes: [], edges: [] });

      expect(draws(() => send({ type: 'updateNode', id: 'a', patch: { name: 'A2' } }))).toBe(false);
      expect(draws(() => send({ type: 'removeEdges', ids: ['e'] }))).toBe(false);
    });

    it('a rename of a selected node while several are selected: the summary shows the count only', async () => {
      const { send } = await open({ nodes: ['a', 'b'], edges: [] });

      expect(draws(() => send({ type: 'updateNode', id: 'a', patch: { name: 'A2' } }))).toBe(false);
      expect(panel().getAttribute('data-mode')).toBe('multiple');
    });
  });

  describe('is drawn again by an edit of what it shows', () => {
    it.each([
      ['name', { name: 'A2' }],
      ['type', { type: 'database' }],
      ['description', { description: 'text' }],
    ])('the %s of the selected node', async (_, patch) => {
      const { send } = await open(node('a'));

      expect(draws(() => send({ type: 'updateNode', id: 'a', patch }))).toBe(true);
    });

    it.each([
      ['name', { name: 'E2' }],
      ['type', { type: 'grpc' }],
      ['description', { description: 'text' }],
    ])('the %s of the selected edge', async (_, patch) => {
      const { send } = await open(edge('e'));

      expect(draws(() => send({ type: 'updateEdge', id: 'e', patch }))).toBe(true);
    });

    it('a rename of a node at the other end of a link of the selected node', async () => {
      const { send } = await open(node('a'));

      expect(draws(() => send({ type: 'updateNode', id: 'b', patch: { name: 'B2' } }))).toBe(true);
      expect(screen.getByTestId('inspector-edge-row').textContent).toContain('B2');
    });

    it('a rename of a node at the end of the selected edge', async () => {
      const { send } = await open(edge('e'));

      expect(draws(() => send({ type: 'updateNode', id: 'a', patch: { name: 'A2' } }))).toBe(true);
      expect(screen.getByTestId('inspector-from').textContent).toContain('A2');
    });

    it('a new link and a removed link of the selected node', async () => {
      const { send } = await open(node('a'));

      expect(
        draws(() => send({ type: 'addEdge', args: { id: 'g', type: 'http', from: 'a', to: 'c' } })),
      ).toBe(true);
      expect(screen.getAllByTestId('inspector-edge-row')).toHaveLength(2);
      expect(draws(() => send({ type: 'removeEdges', ids: ['e'] }))).toBe(true);
      expect(screen.getAllByTestId('inspector-edge-row')).toHaveLength(1);
    });

    it('a change of the selection', async () => {
      const { store } = await open(node('a'));

      expect(draws(() => act(() => store.getState().select(node('c'))))).toBe(true);
      expect(screen.getByTestId('inspector-title').getAttribute('title')).toBe('c');
      expect(draws(() => act(() => store.getState().select(edge('f'))))).toBe(true);
      expect(panel().getAttribute('data-mode')).toBe('edge');
    });

    it('a delete of the selected node', async () => {
      const { send } = await open(node('a'));

      expect(draws(() => send({ type: 'removeNodes', ids: ['a'] }))).toBe(true);
      expect(panel().getAttribute('data-mode')).toBe('empty');
    });

    it('an undo that brings back the earlier name of the selected node', async () => {
      const { store, send } = await open(node('a'));

      send({ type: 'updateNode', id: 'a', patch: { name: 'A2' } });
      expect(draws(() => act(() => store.getState().undo()))).toBe(true);
      expect((screen.getByTestId('inspector-name') as HTMLInputElement).value).toBe('A');
    });
  });
});
