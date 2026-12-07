import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '../../../editor';
import { AppContextProvider, type AppContextValue } from '../../app-context';
import { initI18n } from '../../../i18n';
import type { SchemaFile } from '../../../model';
import { MemoryStorage } from '../../../storage/adapters/memory/memory-storage';
import { createProject, createSchema, type Project } from '../../../storage/projects';
import type { ExportDialogProps } from '../../export';
import type { StatusBarProps } from '../status-bar';
import type { TopBarProps } from '../top-bar';
import type { LeftColumnProps } from './left-column';
import { SessionView } from './session-view';
import type { EditorSession, Session } from './use-editor-session';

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

vi.mock('../../../canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../canvas')>();
  return { ...original, Canvas: () => <div data-testid="canvas" /> };
});
vi.mock('../top-bar', async (importOriginal) => {
  const original = await importOriginal<typeof import('../top-bar')>();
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
vi.mock('../status-bar', async (importOriginal) => {
  const original = await importOriginal<typeof import('../status-bar')>();
  return {
    ...original,
    StatusBar: (props: StatusBarProps) => {
      seen.statusBar++;
      seen.props.statusBar = props;
      return original.StatusBar(props);
    },
  };
});
vi.mock('../inspector', async (importOriginal) => {
  const original = await importOriginal<typeof import('../inspector')>();
  return {
    ...original,
    Inspector: (props: Parameters<typeof original.Inspector>[0]) => {
      seen.inspector++;
      return original.Inspector(props);
    },
  };
});
vi.mock('../../export', () => ({
  ExportDialog: (props: ExportDialogProps) => {
    seen.exportDialog++;
    seen.props.exportDialog = props;
    return null;
  },
}));

beforeAll(() => initI18n('en'));

const openSettings = vi.fn();
const appContext = { openSettings } as unknown as AppContextValue;
afterEach(cleanup);

async function setup() {
  const storage = new MemoryStorage();
  const created = await createProject(storage, '/p', 'Chat');
  if (!created.ok) throw new Error('setup');
  const withSchema = await createSchema(storage, created.value, 'Overview');
  if (!withSchema.ok) throw new Error('setup');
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
  };
  const model = {
    project,
    session,
    loading: false,
    busy: false,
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
      <SessionView model={model} session={session} autosave onToggleAutosave={() => {}} />
    </AppContextProvider>,
  );
  return store;
}

const counts = () => ({ ...seen });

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
  it('a move of a node draws the inspector only; the bars, the palette and the dialog stay', async () => {
    const store = await setup();
    // the first edit of all turns undo on, which the top bar shows
    act(() => {
      store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 10, y: 10 }] });
    });
    const before = counts();
    expect(before.inspector).toBeGreaterThan(0);

    act(() => {
      store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 20, y: 20 }] });
    });

    const after = counts();
    expect(after.inspector).toBeGreaterThan(before.inspector);
    expect(after.topBar).toBe(before.topBar);
    expect(after.leftColumn).toBe(before.leftColumn);
    expect(after.statusBar).toBe(before.statusBar);
    expect(after.exportDialog).toBe(before.exportDialog);
  });

  it('a change of the selection draws the inspector only', async () => {
    const store = await setup();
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
    // the first edit of all turns undo on, which the top bar shows: after it only the dialog is left to follow a move
    move(10);
    act(() => seen.props.topBar?.onExport());
    expect(seen.props.exportDialog?.open).toBe(true);
    const openDraws = seen.exportDialog;

    move(20);

    expect(seen.exportDialog).toBeGreaterThan(openDraws);
    expect(seen.props.exportDialog?.schema.layout.nodes.a).toEqual({ x: 20, y: 20 });

    act(() => seen.props.exportDialog?.onClose());
    const closedDraws = seen.exportDialog;
    move(50);
    expect(seen.exportDialog).toBe(closedDraws);

    act(() => seen.props.topBar?.onExport());
    expect(seen.props.exportDialog?.schema.layout.nodes.a).toEqual({ x: 50, y: 50 });
  });

  it('a node added from the palette is placed by the schema of that moment, also through an old handler', async () => {
    const store = await setup();
    const onAdd = seen.props.leftColumn?.onAdd;
    if (onAdd === undefined) throw new Error('no palette');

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
    expect(schema.nodes.map((n) => n.id)).toEqual(['b']);
    expect(schema.edges).toEqual([]);
    act(() => store.getState().undo());
    expect(store.getState().schema.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(store.getState().schema.edges.map((e) => e.id)).toEqual(['e']);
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
