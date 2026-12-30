import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { EditorProvider, useEditor } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { ModelError } from '@/model/ops';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  contractsFileOf,
  createProject,
  createSchema,
  loadSchema,
  saveSchema,
} from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { makeOldDate } from '@/storage/testing/clock';
import { nextTask } from '@/storage/testing/tasks';
import { isContractsPath } from '@/storage/testing/paths';
import { EditorScreen } from './editor-screen';
import { noticeText } from './errors';
import { createProjectSession } from './project-session';
import { useSessionCommands } from './use-session-commands';

const probe: { store: EditorStore | null } = { store: null };

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  function Canvas() {
    const select = useEditor((state) => state.select);

    return (
      <div data-testid="canvas" className="react-flow">
        {['e1', 'e2', 'e3'].map((id) => (
          <button
            key={id}
            data-testid={`pick-${id}`}
            onClick={() => select({ nodes: [], edges: [id] })}
          />
        ))}
      </div>
    );
  }

  return {
    ...original,
    Canvas,
    useCanvasApi: () => ({
      ...original.useCanvasApi(),
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    }),
  };
});

vi.mock('@/editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/editor')>();

  return {
    ...original,
    EditorProvider: (props: Parameters<typeof EditorProvider>[0]) => {
      probe.store = props.store;

      return original.EditorProvider(props);
    },
  };
});

beforeAll(() => initI18n('en'));

beforeEach(() => {
  probe.store = null;
});

afterEach(cleanup);

type Edges = Record<string, ContractsFile['edges'][string]>;

/**
 * `e1` `a` -> `b` with a contract, `e2` `a` -> `b` with no contracts, `e3` a loop on `a`, `e4` `b` -> `a` of the same
 * type as `e1`.
 */
const EDGES: SchemaEdge[] = [
  { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 1 },
  { id: 'e2', type: 'async', from: { node: 'a' }, to: { node: 'b' } },
  { id: 'e3', type: 'generic', from: { node: 'a' }, to: { node: 'a' } },
];

function e1Contracts(): Edges {
  return {
    e1: [
      { id: 'c1', form: 'http', method: 'GET', path: '/x', responsibility: { from: 'A' } },
    ] as Edges[string],
  };
}

async function createWorld(
  options: {
    contracts?: string | null | ((schemaId: string) => string | null);
    edges?: SchemaEdge[];
  } = {},
) {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate }),
  );
  const first = unwrap(
    await createSchema({ adapter: storage, project }, 'Alpha', { now: makeOldDate }),
  );

  project = first.project;
  const schemaId = first.schema.id;
  const edges = options.edges ?? EDGES;
  const schema = blankSchema({
    id: schemaId,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges,
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
      edges: Object.fromEntries(edges.map((edge) => [edge.id, { waypoints: [] }])),
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now: makeOldDate }));
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );
  const file = (contractsEdges: Edges): string =>
    serializeContracts({ formatVersion: 1, schemaId, edges: contractsEdges } as ContractsFile);

  const givenText = () => {
    if (typeof options.contracts === 'function') {
      return options.contracts(schemaId);
    }

    if (options.contracts === undefined) {
      return file(e1Contracts());
    }

    return options.contracts;
  };

  const given = givenText();

  if (given !== null) {
    await storage.writeText(contractsPath, given);
  }

  return { storage, project, schemaId, contractsPath, file };
}

/** The real session of the project over the world: its store, its contracts part, its reads. */
async function openSession(world: Awaited<ReturnType<typeof createWorld>>) {
  const session = createProjectSession({
    storage: world.storage,
    initial: world.project,
    isAutosaveOn: () => false,
    onLeave: vi.fn(),
  });

  session.start();
  await nextTask();
  const open = () => session.getSnapshot().session!;
  const mark = world.storage.log.length;

  return {
    open,
    reads: () =>
      world.storage.log
        .slice(mark)
        .filter((call) => call.op === 'readText' && isContractsPath(call.path)).length,
  };
}

function mountHook(
  session: ReturnType<ReturnType<typeof createProjectSession>['getSnapshot']>['session'],
) {
  const report = vi.fn<(notice: EditorNotice | null) => void>();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EditorProvider store={session!.store}>{children}</EditorProvider>
  );
  const hook = renderHook(
    () =>
      useSessionCommands({
        session: session!,
        isBusy: false,
        report,
        canvas: { screenToSheet: (point) => point },
        sheetRef: { current: null },
        measureCorner: () => (corner) => ({ x: corner.x, y: corner.y }),
      }),
    { wrapper },
  );

  return { report, hook };
}

function edgeOf(store: EditorStore, id: string) {
  return store.getState().schema.edges.find((edge) => edge.id === id)!;
}

function ends(store: EditorStore, id: string) {
  return `${edgeOf(store, id).from.node}>${edgeOf(store, id).to.node}`;
}

function responseOf(store: EditorStore) {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    return phase.kind;
  }

  return (phase.doc.edges['e1']?.[0] as { responsibility?: unknown } | undefined)?.responsibility;
}

describe('reverseEdge: the phases of the contracts, one by one', () => {
  it('ready, index > 0: one step of both parts at once (nothing to wait for), the selection stays', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store, contracts } = openedSession.open();

    await contracts.enter();
    store.getState().select({ nodes: [], edges: ['e1'] });
    const { report, hook } = mountHook(openedSession.open());
    const settled = hook.result.current.reverseEdge('e1');

    expect(settled).toBeUndefined();
    expect(ends(store, 'e1')).toBe('b>a');
    expect(responseOf(store)).toEqual({ to: 'A' });
    expect(edgeOf(store, 'e1').contractCount).toBe(1);
    expect(store.getState().selection).toEqual({ nodes: [], edges: ['e1'] });
    expect(store.getState().undoScope).toEqual({ kind: 'reversal', edges: ['e1'] });
    expect(report).not.toHaveBeenCalled();
    store.getState().undo();
    expect(ends(store, 'e1')).toBe('a>b');
    expect(responseOf(store)).toEqual({ from: 'A' });
  });

  it('unloaded, index > 0: the file is read, then the step of both parts; the document is held', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());
    const pending = hook.result.current.reverseEdge('e1');

    expect(pending).toBeInstanceOf(Promise);
    expect(ends(store, 'e1')).toBe('a>b');
    await act(() => pending!);
    expect(openedSession.reads()).toBe(1);
    expect(ends(store, 'e1')).toBe('b>a');
    expect(responseOf(store)).toEqual({ to: 'A' });
    // A step of the contracts in the history keeps the document from being released
    expect(store.getState().contracts.kind).toBe('ready');
    expect(report).not.toHaveBeenCalled();
  });

  it('unloaded, index 0: the contracts are read all the same (the store does not trust the index); a step of the schema alone, the document is released', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e2')!);
    expect(openedSession.reads()).toBe(1);
    expect(ends(store, 'e2')).toBe('b>a');
    expect(store.getState().undoScope).toMatchObject({ kind: 'schema' });
    expect(store.getState().contracts.kind).toBe('unloaded');
    expect(report).not.toHaveBeenCalled();
  });

  it('a click while the contracts are read is ignored: one step, one read', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const held = world.storage.hold('readText', isContractsPath);
    const { hook } = mountHook(openedSession.open());
    const first = hook.result.current.reverseEdge('e1');

    await held.reached;
    expect(store.getState().contracts.kind).toBe('loading');
    expect(hook.result.current.reverseEdge('e1')).toBeUndefined();
    expect(hook.result.current.reverseEdge('e2')).toBeUndefined();
    held.release();
    await act(() => first!);
    expect(ends(store, 'e1')).toBe('b>a');
    expect(ends(store, 'e2')).toBe('a>b');
    expect(openedSession.reads()).toBe(1);
    // The guard is lifted when the read ends
    store.getState().undo();
    expect(hook.result.current.reverseEdge('e1')).toBeUndefined();
    expect(ends(store, 'e1')).toBe('b>a');
  });

  it.each([
    ['corrupt', '{ not json'],
    ['a shape the format does not know', '{"formatVersion":1,"schemaId":"x","edges":5}'],
  ])('blocked (%s), index > 0: refused with the path, nothing is touched', async (_, text) => {
    const world = await createWorld({ contracts: text });
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledExactlyOnceWith({
      kind: 'reverseBlocked',
      path: world.contractsPath,
    });
    expect(
      noticeText(
        ((key: string, options?: { path?: string }) => `${key}|${options?.path}`) as never,
        report.mock.calls[0]![0]!,
      ),
    ).toBe(`editor.screen.alerts.reverseBlocked|${world.contractsPath}`);
    expect(ends(store, 'e1')).toBe('a>b');
    expect(store.getState().contracts.kind).toBe('blocked');
    expect(store.getState().canUndo).toBe(false);
  });

  it('blocked, index 0: refused as well (what the unreadable file holds is not known); the next click reads again and goes through once the file is mended', async () => {
    const world = await createWorld({ contracts: '{ not json' });
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e2')!);
    expect(report).toHaveBeenLastCalledWith({ kind: 'reverseBlocked', path: world.contractsPath });
    expect(ends(store, 'e2')).toBe('a>b');
    expect(openedSession.reads()).toBe(1);

    await world.storage.writeText(world.contractsPath, world.file(e1Contracts()));
    report.mockClear();
    await act(() => hook.result.current.reverseEdge('e2')!);
    expect(openedSession.reads()).toBe(2);
    expect(ends(store, 'e2')).toBe('b>a');
    expect(report).not.toHaveBeenCalled();
  });

  it('blocked, still blocked after the repeated read: refused again, the file is read every time', async () => {
    const world = await createWorld({ contracts: '{ not json' });
    const openedSession = await openSession(world);
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(openedSession.reads()).toBe(2);
    expect(report).toHaveBeenCalledTimes(2);
    expect(ends(openedSession.open().store, 'e1')).toBe('a>b');
  });

  it('no file while the index promises contracts: blocked "missing", refused with the path', async () => {
    const world = await createWorld({ contracts: null });
    const openedSession = await openSession(world);
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledExactlyOnceWith({
      kind: 'reverseBlocked',
      path: world.contractsPath,
    });
    expect(ends(openedSession.open().store, 'e1')).toBe('a>b');
  });

  it('no file, index 0: an empty document, a step of the schema alone', async () => {
    // No edge of the schema promises contracts, so the missing file is an empty document
    const world = await createWorld({
      contracts: null,
      edges: EDGES.map((edge) => ({ ...edge, contractCount: undefined })),
    });
    const openedSession = await openSession(world);
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e2')!);
    expect(ends(openedSession.open().store, 'e2')).toBe('b>a');
    expect(report).not.toHaveBeenCalled();
  });

  it('a file of a newer version: its own notice, no path, nothing is touched', async () => {
    const world = await createWorld({
      contracts: (id) => JSON.stringify({ formatVersion: 99, schemaId: id, edges: {} }),
    });
    const openedSession = await openSession(world);
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledExactlyOnceWith({ kind: 'reverseNewerVersion' });
    expect(ends(openedSession.open().store, 'e1')).toBe('a>b');
    expect(openedSession.open().store.getState().contracts.kind).toBe('blocked');
  });

  it('a file of a newer version is known: the next click refuses at once, the loader is not called, the file is not read again', async () => {
    const world = await createWorld({
      contracts: (id) => JSON.stringify({ formatVersion: 99, schemaId: id, edges: {} }),
    });
    const openedSession = await openSession(world);
    const real = openedSession.open();
    const withContracts = vi.fn(real.contracts.withContracts);
    const session = { ...real, contracts: { ...real.contracts, withContracts } };
    const { report, hook } = mountHook(session as typeof real);

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(withContracts).toHaveBeenCalledTimes(1);
    expect(openedSession.reads()).toBe(1);
    report.mockClear();
    expect(hook.result.current.reverseEdge('e2')).toBeUndefined();
    expect(report).toHaveBeenCalledExactlyOnceWith({ kind: 'reverseNewerVersion' });
    expect(withContracts).toHaveBeenCalledTimes(1);
    expect(openedSession.reads()).toBe(1);
    expect(hook.result.current.isReversePending).toBe(false);
    expect(ends(real.store, 'e2')).toBe('a>b');
    expect(real.store.getState().canUndo).toBe(false);
  });

  it('reversePending is true for the time of the read and false after; undo and redo report whether a step was made', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const held = world.storage.hold('readText', isContractsPath);
    const { hook } = mountHook(openedSession.open());

    expect(hook.result.current.isReversePending).toBe(false);
    let first: Promise<void> | undefined;

    act(() => {
      first = hook.result.current.reverseEdge('e1');
    });

    await held.reached;
    expect(hook.result.current.isReversePending).toBe(true);
    expect(hook.result.current.undo()).toBe(false);
    expect(hook.result.current.redo()).toBe(false);
    held.release();
    await act(() => first!);
    expect(hook.result.current.isReversePending).toBe(false);
    expect(ends(store, 'e1')).toBe('b>a');
    expect(hook.result.current.undo()).toBe(true);
    expect(ends(store, 'e1')).toBe('a>b');
    expect(hook.result.current.redo()).toBe(true);
    expect(ends(store, 'e1')).toBe('b>a');
  });

  it('a file of another schema (foreign): refused with the path', async () => {
    const world = await createWorld({
      contracts: () =>
        serializeContracts({ formatVersion: 1, schemaId: 'other', edges: {} } as ContractsFile),
    });
    const openedSession = await openSession(world);
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledExactlyOnceWith({
      kind: 'reverseBlocked',
      path: world.contractsPath,
    });
    expect(ends(openedSession.open().store, 'e1')).toBe('a>b');
  });

  it('a contract of an unknown form: refused whole, S and C as they were, no step in the history, the document is let go', async () => {
    const world = await createWorld({
      contracts: (id) =>
        serializeContracts({
          formatVersion: 1,
          schemaId: id,
          edges: { e1: [{ id: 'z1', form: 'quantum', responsibility: { from: 'A' } }] },
        } as unknown as ContractsFile),
    });
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledExactlyOnceWith({ kind: 'reverseUnknownForm' });
    expect(ends(store, 'e1')).toBe('a>b');
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().contracts.kind).toBe('unloaded');
  });

  it('a loop: refused by the model, not changed (the button is not enabled for it, this is the safety net)', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store, contracts } = openedSession.open();

    await contracts.enter();
    const { report, hook } = mountHook(openedSession.open());

    hook.result.current.reverseEdge('e3');
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]![0]).toMatchObject({
      kind: 'rejected',
      error: { code: 'loop_edge' },
    });
    expect(store.getState().canUndo).toBe(false);
  });

  it('an edge that is gone: rejected with not_found', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);

    await openedSession.open().contracts.enter();
    const { report, hook } = mountHook(openedSession.open());

    hook.result.current.reverseEdge('ghost');
    expect(report.mock.calls[0]![0]).toMatchObject({
      kind: 'rejected',
      error: { code: 'not_found' },
    });
  });

  it('the edge becomes a twin of another one: told as after a change of type, the reversal stands', async () => {
    const world = await createWorld({
      edges: [...EDGES, { id: 'e4', type: 'http', from: { node: 'b' }, to: { node: 'a' } }],
    });
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const { report, hook } = mountHook(openedSession.open());

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(ends(store, 'e1')).toBe('b>a');
    expect(report).toHaveBeenCalledExactlyOnceWith({
      kind: 'duplicateEdgeRetyped',
      from: 'B',
      to: 'A',
      type: 'HTTP',
    });
  });

  it('no result of the loader (a chunk that did not come, a dropped load): "not applied", nothing is touched', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const real = openedSession.open();
    const session = { ...real, contracts: { ...real.contracts, withContracts: async () => null } };
    const { report, hook } = mountHook(session as typeof real);

    await act(() => hook.result.current.reverseEdge('e1')!);
    expect(report).toHaveBeenCalledTimes(1);
    const notice = report.mock.calls[0]![0]!;

    expect(notice).toMatchObject({ kind: 'rejected' });
    expect((notice as { error: unknown }).error).toBeInstanceOf(ModelError);
    expect(noticeText(((key: string) => key) as never, notice)).toBe(
      'editor.screen.alerts.rejected',
    );
    expect(ends(real.store, 'e1')).toBe('a>b');
    expect(real.store.getState().canUndo).toBe(false);
  });

  it('no result after the sheet is gone (the session was changed): no notice for the next session', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const real = openedSession.open();
    let finish: () => void = () => {};
    const late = new Promise<null>((resolve) => {
      finish = () => resolve(null);
    });
    const session = { ...real, contracts: { ...real.contracts, withContracts: () => late } };
    const { report, hook } = mountHook(session as unknown as typeof real);
    const pending = hook.result.current.reverseEdge('e1')!;

    hook.unmount();
    finish();
    await pending;
    expect(report).not.toHaveBeenCalled();
  });
});

describe('SSD-751 tester: unmount while the contracts are read', () => {
  it('busy is lifted by the end of the read, no console errors, undo works again', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const real = openedSession.open();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let finish: () => void = () => {};
    const late = new Promise<null>((resolve) => {
      finish = () => resolve(null);
    });
    const session = { ...real, contracts: { ...real.contracts, withContracts: () => late } };
    const { hook } = mountHook(session as unknown as typeof real);
    const pending = hook.result.current.reverseEdge('e1')!;

    await act(async () => {});
    expect(hook.result.current.isReversePending).toBe(true);
    hook.unmount();
    finish();
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('noticeText of the refusals of the reversal', () => {
  it('names the file for a blocked read and says nothing of a path for the others', () => {
    const translate = ((key: string, options?: { path?: string }) =>
      options?.path === undefined ? key : `${key}:${options.path}`) as never;

    expect(noticeText(translate, { kind: 'reverseBlocked', path: '/p/x.contracts.json' })).toBe(
      'editor.screen.alerts.reverseBlocked:/p/x.contracts.json',
    );
    expect(noticeText(translate, { kind: 'reverseNewerVersion' })).toBe(
      'editor.screen.alerts.reverseNewerVersion',
    );
    expect(noticeText(translate, { kind: 'reverseUnknownForm' })).toBe(
      'editor.screen.alerts.reverseUnknownForm',
    );
  });
});

describe('the screen: the button of the inspector, as the user meets it', () => {
  async function openScreen(options: Parameters<typeof createWorld>[0] = {}) {
    const world = await createWorld(options);

    render(
      <AppContextProvider value={fakeAppContext({ storage: world.storage })}>
        <EditorScreen dir={world.project.dir} onBack={vi.fn()} />
      </AppContextProvider>,
    );
    await screen.findByTestId('title-block');

    return world;
  }

  const pick = (id: string) => fireEvent.click(screen.getByTestId(`pick-${id}`));
  const text = (testId: string) => screen.getByTestId(testId).textContent;
  const button = () => screen.getByTestId('inspector-reverse');
  const buttonState = () => ({
    busy: button().getAttribute('aria-busy'),
    disabled: button().getAttribute('aria-disabled'),
    isNativeDisabled: button().hasAttribute('disabled'),
  });
  const readInspector = () => ({
    from: text('inspector-from'),
    to: text('inspector-to'),
    entry: screen.getByTestId('contracts-entry').getAttribute('aria-label'),
  });
  // The ends are swapped a moment before the screen is free again: till then a click or an undo does nothing.
  const idle = () => waitFor(() => expect(button().getAttribute('aria-busy')).toBeNull());

  it('unloaded, index > 0: busy while the file is read (no text, not clickable twice), then From and To are swapped, the count is the same, the selection stays', async () => {
    const world = await openScreen();
    const held = world.storage.hold('readText', isContractsPath);

    pick('e1');
    const busy = button().getAttribute('aria-busy');

    expect({ ...readInspector(), button: button().textContent, busy }).toEqual({
      from: 'A',
      to: 'B',
      entry: 'Contracts (1)',
      button: '⇄ Reverse',
      busy: null,
    });

    fireEvent.click(button());
    await held.reached;
    await waitFor(() => expect(button().getAttribute('aria-busy')).toBe('true'));
    expect({ ...buttonState(), text: button().textContent }).toEqual({
      busy: 'true',
      disabled: 'true',
      isNativeDisabled: false,
      text: '⇄ Reverse',
    });
    fireEvent.click(button());
    expect(text('inspector-from')).toBe('A');

    held.release();
    await waitFor(() => expect(text('inspector-from')).toBe('B'));
    await idle();
    // One click took one step: the ready document is reversed once
    expect({
      ...readInspector(),
      disabled: button().getAttribute('aria-disabled'),
      selection: probe.store!.getState().selection,
      alert: screen.queryByRole('alert'),
      undoScope: probe.store!.getState().undoScope,
    }).toEqual({
      from: 'B',
      to: 'A',
      entry: 'Contracts (1)',
      disabled: null,
      selection: { nodes: [], edges: ['e1'] },
      alert: null,
      undoScope: { kind: 'reversal', edges: ['e1'] },
    });
  });

  it('ready: the second click reverses back at once, with no waiting', async () => {
    await openScreen();
    pick('e1');
    fireEvent.click(button());
    await waitFor(() => expect(text('inspector-from')).toBe('B'));
    await idle();
    fireEvent.click(button());
    expect(text('inspector-from')).toBe('A');
    expect(probe.store!.getState().selection).toEqual({ nodes: [], edges: ['e1'] });
  });

  it('index 0: the schema alone is turned', async () => {
    await openScreen();
    pick('e2');
    fireEvent.click(button());
    await waitFor(() => expect(text('inspector-from')).toBe('B'));
    expect(text('inspector-to')).toBe('A');
    expect(probe.store!.getState().undoScope).toMatchObject({ kind: 'schema' });
  });

  it('a loop: aria-disabled and not disabled, the hint says why and is tied to the button, Tab reaches it, a click does nothing', async () => {
    await openScreen();
    pick('e3');
    const element = button();

    expect(element.getAttribute('aria-disabled')).toBe('true');
    expect(element.hasAttribute('disabled')).toBe(false);
    expect(element.getAttribute('tabindex')).toBeNull();
    const hint = document.getElementById(element.getAttribute('aria-describedby')!);

    expect(hint?.textContent).toBe('A loop cannot be reversed: both ends are the same node.');
    element.focus();
    expect(document.activeElement).toBe(element);
    fireEvent.click(element);
    expect(probe.store!.getState().canUndo).toBe(false);
    expect(text('inspector-from')).toBe('A');
    expect(text('inspector-to')).toBe('A');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a usual edge has no hint and no aria-describedby', async () => {
    await openScreen();
    pick('e1');
    expect(button().getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByTestId('inspector-reverse-loop')).toBeNull();
  });

  it('blocked: the red bar names the file, the edge is as it was, and the button is available again', async () => {
    const world = await openScreen({ contracts: '{ not json' });

    pick('e1');
    fireEvent.click(button());
    const bar = await screen.findByRole('alert');

    expect(bar.textContent).toContain(
      `The edge was not reversed: the contracts file ${world.contractsPath} could not be read.`,
    );
    expect(text('inspector-from')).toBe('A');
    expect(probe.store!.getState().canUndo).toBe(false);
    await idle();
    expect(button().getAttribute('aria-disabled')).toBeNull();
  });

  it('a file of a newer version: "Update the app"', async () => {
    await openScreen({
      contracts: (id) => JSON.stringify({ formatVersion: 99, schemaId: id, edges: {} }),
    });
    pick('e1');
    fireEvent.click(button());
    const bar = await screen.findByRole('alert');

    expect(bar.textContent).toContain('written by a newer version of the app. Update the app.');
    expect(text('inspector-from')).toBe('A');
  });

  it('a contract of an unknown form: its own bar, the edge as it was', async () => {
    await openScreen({
      contracts: (id) =>
        serializeContracts({
          formatVersion: 1,
          schemaId: id,
          edges: { e1: [{ id: 'z1', form: 'quantum' }] },
        } as unknown as ContractsFile),
    });
    pick('e1');
    fireEvent.click(button());
    const bar = await screen.findByRole('alert');

    expect(bar.textContent).toContain('contracts of an unknown kind');
    expect(text('inspector-from')).toBe('A');
    expect(probe.store!.getState().canUndo).toBe(false);
  });

  it('a twin: the edge is turned and the screen says there are two like it', async () => {
    await openScreen({
      edges: [...EDGES, { id: 'e4', type: 'http', from: { node: 'b' }, to: { node: 'a' } }],
    });
    pick('e1');
    fireEvent.click(button());
    await waitFor(() => expect(text('inspector-from')).toBe('B'));
    const bar = await screen.findByRole('alert');

    expect(bar.textContent).toContain('B');
    expect(bar.textContent).toContain('HTTP');
  });

  describe('a reversal that waits for the contracts', () => {
    const status = () => screen.getByTestId('frame-status').textContent;
    const ctrlZ = () => fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    const metaZ = () => fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    const ctrlShiftZ = () =>
      fireEvent.keyDown(document.body, { key: 'Z', ctrlKey: true, shiftKey: true });
    const metaShiftZ = () =>
      fireEvent.keyDown(document.body, { key: 'z', metaKey: true, shiftKey: true });
    const ctrlY = () => fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true });

    it('the button of another selected edge is busy too and does nothing; free after the read, and reverses', async () => {
      const world = await openScreen();
      const held = world.storage.hold('readText', isContractsPath);

      pick('e1');
      fireEvent.click(button());
      await held.reached;
      pick('e2');
      expect(text('inspector-from')).toBe('A');
      expect(buttonState()).toEqual({ busy: 'true', disabled: 'true', isNativeDisabled: false });
      fireEvent.click(button());
      const { canUndo } = probe.store!.getState();
      const clicked = { from: text('inspector-from'), e2: ends(probe.store!, 'e2'), canUndo };

      expect(clicked).toEqual({ from: 'A', e2: 'a>b', canUndo: false });

      held.release();
      await waitFor(() => expect(ends(probe.store!, 'e1')).toBe('b>a'));
      await idle();
      expect(button().getAttribute('aria-disabled')).toBeNull();
      expect(ends(probe.store!, 'e2')).toBe('a>b');
      fireEvent.click(button());
      await waitFor(() => expect(text('inspector-from')).toBe('B'));
      expect(ends(probe.store!, 'e2')).toBe('b>a');
    });

    it('undo is not done meanwhile (keys and button), nothing is announced; after the read it undoes the reversal', async () => {
      const world = await openScreen();

      pick('e2');
      fireEvent.click(button());
      await waitFor(() => expect(ends(probe.store!, 'e2')).toBe('b>a'));
      await idle();
      await waitFor(() => expect(probe.store!.getState().contracts.kind).toBe('unloaded'));
      const held = world.storage.hold('readText', isContractsPath);

      pick('e1');
      fireEvent.click(button());
      await held.reached;

      ctrlZ();
      metaZ();
      fireEvent.click(screen.getByTestId('btn-undo'));
      expect(ends(probe.store!, 'e2')).toBe('b>a');
      expect(probe.store!.getState().canUndo).toBe(true);
      expect(status()).toBe('');

      held.release();
      await waitFor(() => expect(ends(probe.store!, 'e1')).toBe('b>a'));
      await idle();
      ctrlZ();
      expect(ends(probe.store!, 'e1')).toBe('a>b');
      expect(ends(probe.store!, 'e2')).toBe('b>a');
      expect(status()).toBe('Undone: edge reversal, back to A → B');
    });

    it('redo is not done meanwhile (keys and button), nothing is announced', async () => {
      const world = await openScreen();

      pick('e2');
      fireEvent.click(button());
      await waitFor(() => expect(ends(probe.store!, 'e2')).toBe('b>a'));
      await idle();
      fireEvent.click(screen.getByTestId('btn-undo'));
      expect(ends(probe.store!, 'e2')).toBe('a>b');
      await waitFor(() => expect(probe.store!.getState().contracts.kind).toBe('unloaded'));
      const before = status();
      const held = world.storage.hold('readText', isContractsPath);

      pick('e1');
      fireEvent.click(button());
      await held.reached;

      ctrlShiftZ();
      metaShiftZ();
      ctrlY();
      fireEvent.click(screen.getByTestId('btn-redo'));
      expect(ends(probe.store!, 'e2')).toBe('a>b');
      expect(probe.store!.getState().canRedo).toBe(true);
      expect(status()).toBe(before);
      held.release();
      await waitFor(() => expect(ends(probe.store!, 'e1')).toBe('b>a'));
    });

    it('a file of a newer version already known: refused at once, the file is not read again, S and C are as they were', async () => {
      const world = await openScreen({
        contracts: (id) => JSON.stringify({ formatVersion: 99, schemaId: id, edges: {} }),
      });

      pick('e1');
      fireEvent.click(button());
      const first = await screen.findByRole('alert');

      expect(first.textContent).toContain('Update the app');
      await waitFor(() => expect(probe.store!.getState().contracts.kind).toBe('blocked'));
      await idle();
      const reads = () =>
        world.storage.log.filter((call) => call.op === 'readText' && isContractsPath(call.path))
          .length;
      const text0 = await world.storage.readText(world.contractsPath);
      const before = reads();

      fireEvent.click(button());
      await screen.findByRole('alert');
      expect(reads()).toBe(before);
      expect(await world.storage.readText(world.contractsPath)).toBe(text0);
      expect(ends(probe.store!, 'e1')).toBe('a>b');
      expect(button().getAttribute('aria-busy')).toBeNull();
    });
  });
});

describe('SSD-744 acc: the refusals of the reversal', () => {
  it.each([
    ['conflict', { code: 'conflict', path: '/p/other.contracts.json', ownerId: 's2' }],
    ['io', { code: 'io', path: '/p/io.contracts.json' }],
  ])(
    'blocked %s after the read: reverseBlocked with the path of the block, S untouched, no step',
    async (_, block) => {
      const world = await createWorld();
      const openedSession = await openSession(world);
      const real = openedSession.open();
      const session = {
        ...real,
        contracts: {
          ...real.contracts,
          withContracts: async <Value,>(run: (phase: never) => Value) =>
            run({ kind: 'blocked', block } as never),
        },
      };
      const { report, hook } = mountHook(session as typeof real);

      await act(() => hook.result.current.reverseEdge('e1')!);
      expect(report).toHaveBeenCalledExactlyOnceWith({ kind: 'reverseBlocked', path: block.path });
      expect(ends(real.store, 'e1')).toBe('a>b');
      expect(real.store.getState().canUndo).toBe(false);
    },
  );

  it('the four bars in Russian, word for word from the locale', async () => {
    const { i18n, setLanguage } = await import('@/i18n');

    await setLanguage('ru');

    try {
      const translate = i18n.t.bind(i18n) as never;

      expect(
        noticeText(translate, { kind: 'reverseBlocked', path: '/p/Альфа.contracts.json' }),
      ).toBe(
        'Связь не развёрнута: файл контрактов /p/Альфа.contracts.json не прочитан. Причина и действия — в «Контракты» этой связи.',
      );
      expect(noticeText(translate, { kind: 'reverseNewerVersion' })).toBe(
        'Связь не развёрнута: контракты записаны более новой версией приложения. Обновите приложение.',
      );
      expect(noticeText(translate, { kind: 'reverseUnknownForm' })).toBe(
        'Связь не развёрнута: у неё есть контракты незнакомого вида из более новой версии приложения.',
      );
      expect(
        noticeText(translate, {
          kind: 'rejected',
          error: new ModelError('contracts_unavailable', 'x'),
        }),
      ).toBe('Изменение не применено.');
    } finally {
      await setLanguage('en');
    }
  });

  it('a second call while the read is held makes no second read even for another edge, and the null path stays silent of steps', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const held = world.storage.hold('readText', isContractsPath);
    const { report, hook } = mountHook(openedSession.open());
    const first = hook.result.current.reverseEdge('e1')!;

    await held.reached;

    for (let i = 0; i < 3; i += 1) {
      hook.result.current.reverseEdge('e1');
    }

    held.release();
    await act(() => first);
    expect(openedSession.reads()).toBe(1);
    expect(ends(store, 'e1')).toBe('b>a');
    store.getState().undo();
    expect(ends(store, 'e1')).toBe('a>b');
    expect(store.getState().canUndo).toBe(false);
    expect(report).not.toHaveBeenCalled();
  });
});

describe('SSD-822: a way out waits for the reversal that waits for the contracts', () => {
  /** The session over the world with the real hook on its open sheet; the read of the contracts is held. */
  async function waiting(
    options: Parameters<typeof createWorld>[0] & { hasNoChunk?: boolean; autosave?: boolean } = {},
  ) {
    const world = await createWorld(options);
    const second = unwrap(
      await createSchema({ adapter: world.storage, project: world.project }, 'Beta', {
        now: makeOldDate,
      }),
    );
    const beta = second.schema.id;
    const onLeave = vi.fn();
    const session = createProjectSession({
      storage: world.storage,
      initial: second.project,
      isAutosaveOn: () => options.autosave ?? true,
      onLeave,
    });

    session.start();
    await nextTask();
    const real = session.getSnapshot().session!;
    let lose: () => void = () => {};

    if (options.hasNoChunk) {
      const none = new Promise<null>((resolve) => {
        lose = () => resolve(null);
      });

      real.contracts.withContracts = () => none;
    }

    const held = world.storage.hold('readText', isContractsPath);
    const mark = world.storage.log.length;
    const hook = renderHook(
      () =>
        useSessionCommands({
          session: real,
          isBusy: false,
          report: session.report,
          canvas: { screenToSheet: (point) => point },
          sheetRef: { current: null },
          measureCorner: () => (corner) => corner,
        }),
      {
        wrapper: ({ children }) => <EditorProvider store={real.store}>{children}</EditorProvider>,
      },
    );
    const reverse = () =>
      act(async () => {
        void hook.result.current.reverseEdge('e1');
      });
    const release = () =>
      act(async () => {
        held.release();
        lose();
        await nextTask();
        await nextTask();
      });
    const reads = () =>
      world.storage.log
        .slice(mark)
        .filter((call) => call.op === 'readText' && call.path === world.contractsPath).length;
    const openId = () => session.getSnapshot().session?.schemaId;
    const notice = () => session.getSnapshot().notice;

    return {
      ...world,
      beta,
      session,
      real,
      hook,
      reverse,
      release,
      reads,
      openId,
      notice,
      onLeave,
    };
  }

  const ways = {
    'to the projects': {
      go: (rig: Awaited<ReturnType<typeof waiting>>) => rig.session.leave(),
      taken: (rig: Awaited<ReturnType<typeof waiting>>) => rig.onLeave.mock.calls.length === 1,
    },
    'to another schema': {
      go: (rig: Awaited<ReturnType<typeof waiting>>) => rig.session.select(rig.beta),
      taken: (rig: Awaited<ReturnType<typeof waiting>>) => rig.openId() === rig.beta,
    },
    'to a new schema': {
      go: (rig: Awaited<ReturnType<typeof waiting>>) => {
        void rig.session.create('Gamma');
      },
      taken: (rig: Awaited<ReturnType<typeof waiting>>) =>
        rig.openId() !== rig.schemaId && rig.openId() !== rig.beta,
    },
  };

  it.each(Object.keys(ways) as (keyof typeof ways)[])(
    '%s: not taken until the read ends, then taken with both parts reversed on disk',
    async (name) => {
      const rig = await waiting();

      await rig.reverse();
      expect(rig.session.unsavedWork.hasUnsavedChanges()).toBe(true);

      await act(async () => {
        ways[name].go(rig);
        await nextTask();
      });

      expect(ways[name].taken(rig)).toBe(false);
      expect(rig.session.getSnapshot().leaveQuestion).toBeNull();
      await rig.release();
      expect(ways[name].taken(rig)).toBe(true);
      expect(rig.reads()).toBe(1);
      const schema = unwrap(
        await loadSchema(rig.storage, rig.session.getSnapshot().project, rig.schemaId),
      );

      expect(schema.edges[0]!.from.node).toBe('b');
      expect(await rig.storage.readText(rig.contractsPath)).toContain('"to": "A"');
    },
  );

  it.each(Object.keys(ways) as (keyof typeof ways)[])(
    '%s: a refused reversal stops it and the reason stays; the next one goes',
    async (name) => {
      const rig = await waiting({ contracts: '{' });

      await rig.reverse();
      await act(async () => ways[name].go(rig));
      await rig.release();
      expect(ways[name].taken(rig)).toBe(false);
      expect(rig.openId()).toBe(rig.schemaId);
      expect(rig.notice()).toMatchObject({ kind: 'reverseBlocked' });
      expect(rig.session.unsavedWork.operationError()).toBeInstanceOf(Error);
      expect(rig.session.unsavedWork.hasUnsavedChanges()).toBe(false);

      await act(async () => {
        ways[name].go(rig);
        await nextTask();
      });

      expect(ways[name].taken(rig)).toBe(true);
    },
  );

  it('autosave off: one question, only after the read', async () => {
    const rig = await waiting({ autosave: false });

    rig.real.store.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Z' } });
    await rig.reverse();
    await act(async () => rig.session.leave());
    expect(rig.session.getSnapshot().leaveQuestion).toBeNull();
    await rig.release();
    expect(rig.session.getSnapshot().leaveQuestion).not.toBeNull();
    expect(ends(rig.real.store, 'e1')).toBe('b>a');
  });

  it('nothing waits: the question opens in the same call', async () => {
    const rig = await waiting({ autosave: false });

    rig.real.store.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Z' } });

    act(() => {
      rig.session.leave();
      expect(rig.session.getSnapshot().leaveQuestion).not.toBeNull();
    });
  });

  it('the window waits in flush, and a refusal no sheet could tell is told', async () => {
    const rig = await waiting({ hasNoChunk: true });

    await rig.reverse();
    rig.hook.unmount();
    let isFlushed = false;

    void rig.session.unsavedWork.flush().then(() => {
      isFlushed = true;
    });

    await act(nextTask);
    expect(isFlushed).toBe(false);
    await rig.release();
    expect(isFlushed).toBe(true);
    expect(rig.notice()).toMatchObject({ kind: 'rejected' });
  });

  it.each([
    [true, 'rejected'],
    [false, undefined],
  ])('no sheet, a way out chosen: %s; the bar is %s', async (isLeaving, kind) => {
    const rig = await waiting({ hasNoChunk: true });

    await rig.reverse();
    rig.hook.unmount();

    if (isLeaving) {
      await act(async () => rig.session.select(rig.beta));
    }

    await rig.release();
    expect(rig.openId()).toBe(rig.schemaId);
    expect(rig.notice()?.kind).toBe(kind);
  });

  it('an edge that is gone is no refusal: the way out goes, its bar is not shown over the other schema', async () => {
    const rig = await waiting();

    await rig.reverse();
    rig.real.store.getState().dispatch({ type: 'removeEdges', ids: ['e1'] });
    await act(async () => rig.session.select(rig.beta));
    expect(rig.openId()).toBe(rig.schemaId);
    await rig.release();
    expect(rig.openId()).toBe(rig.beta);
    expect(rig.notice()).toBeNull();
  });

  it.each(['refused first, chosen after', 'chosen first, refused after'])(
    'a way out postponed behind a rename: %s',
    async (order) => {
      const isChosenAfter = order === 'refused first, chosen after';
      const rig = await waiting({ contracts: '{' });

      await rig.reverse();
      const write = rig.storage.hold('writeText', (path) => !isContractsPath(path));
      let renamed: Promise<unknown> = Promise.resolve();

      await act(async () => {
        renamed = rig.session.rename(rig.schemaId, 'Renamed');
        await write.reached;
      });

      if (!isChosenAfter) {
        await act(async () => rig.session.select(rig.beta));
      }

      await rig.release();

      if (isChosenAfter) {
        await act(async () => rig.session.select(rig.beta));
      }

      await act(async () => {
        write.release();
        await renamed;
        await nextTask();
      });

      expect(rig.openId()).toBe(isChosenAfter ? rig.beta : rig.schemaId);
      expect(rig.notice()?.kind).toBe(isChosenAfter ? undefined : 'reverseBlocked');
    },
  );

  it('a rename that failed before the click still keeps the way out, as before (G-24)', async () => {
    const rig = await waiting();

    await rig.reverse();
    await rig.release();
    rig.storage.failOn('writeText', { match: (path) => !isContractsPath(path) });

    await act(async () => {
      document.dispatchEvent(new Event('pointerdown'));
      const renamed = rig.session.rename(rig.schemaId, 'Renamed');

      await nextTask();
      rig.session.select(rig.beta);
      document.dispatchEvent(new Event('pointerup'));
      await renamed;
      await nextTask();
    });

    expect(rig.openId()).toBe(rig.schemaId);
    expect(rig.notice()).toMatchObject({ kind: 'rename' });
  });

  it('the delete of the open schema does not wait, and nothing is told or waited for after it', async () => {
    const rig = await waiting();

    await rig.reverse();
    let isFlushed = false;

    void rig.session.unsavedWork.flush().then(() => {
      isFlushed = true;
    });

    await act(async () => {
      await rig.session.remove(rig.schemaId);
    });

    // The screen takes the old sheet down with its session
    rig.hook.unmount();
    await act(nextTask);
    expect(rig.openId()).toBe(rig.beta);
    expect(isFlushed).toBe(true);
    await rig.release();
    expect(rig.notice()).toBeNull();
    expect(rig.session.unsavedWork.operationError()).toBeNull();
  });

  it.each(['while the delete is written', 'while the neighbour is read'])(
    'a deleted schema whose read ends %s: not written afterwards, no bar over the neighbour',
    async (when) => {
      const rig = await waiting();

      await rig.reverse();
      const alpha = rig.project.manifest.schemas.find((entry) => entry.id === rig.schemaId)!.file;
      const record = rig.storage.hold('writeText', (path) => path.endsWith('project.json'));
      const next = rig.storage.hold(
        'readText',
        (path) => !isContractsPath(path) && /beta/i.test(path),
      );
      let removed: Promise<unknown> = Promise.resolve();

      await act(async () => {
        removed = rig.session.remove(rig.schemaId);
        await record.reached;
      });

      // Read before the files are removed it reverses, after that it finds no file and refuses
      if (when === 'while the delete is written') {
        await rig.release();
      }

      await act(async () => {
        record.release();
        await next.reached;
      });

      const mark = rig.storage.log.length;

      if (when === 'while the neighbour is read') {
        await rig.release();
      }

      await act(async () => {
        await rig.real.persistence.save();
        next.release();
        await removed;
      });

      const written = rig.storage.log
        .slice(mark)
        .filter((call) => call.op === 'writeText')
        .map((call) => call.path);

      expect(written.filter((path) => path === rig.contractsPath || path.endsWith(alpha))).toEqual(
        [],
      );
      expect(rig.openId()).toBe(rig.beta);
      expect(rig.notice()).toBeNull();
    },
  );

  it('after dispose the window does not wait for the read, and a waiting way out is dropped', async () => {
    const rig = await waiting();

    await rig.reverse();
    await act(async () => rig.session.leave());
    rig.session.dispose();
    let isFlushed = false;

    void rig.session.unsavedWork.flush().then(() => {
      isFlushed = true;
    });

    await act(nextTask);
    expect(isFlushed).toBe(true);
    await rig.release();
    expect(rig.onLeave).not.toHaveBeenCalled();
    expect(rig.notice()).toBeNull();
  });
});
