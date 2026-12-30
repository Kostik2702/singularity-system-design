import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasProps } from '@/common/types/canvas/canvas';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { Project } from '@/common/types/storage/projects/project';
import { EditorProvider, useEditor } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { makeOldDate } from '@/storage/testing/clock';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { EditorScreen } from './editor-screen';

// The sheet of the test: the node and edge picks, and what `Canvas` was given each time it was drawn.
const VIEWPORT = { x: 12, y: 34, zoom: 1.5 };
const probe: {
  store: EditorStore | null;
  viewports: (CanvasProps['initialViewport'] | undefined)[];
  /** `.react-flow` is in the document and a hidden ancestor is on it, seen at some moment. */
  hasSeenHeldSheet: boolean;
} = { store: null, viewports: [], hasSeenHeldSheet: false };

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  function Canvas(props: CanvasProps) {
    useEffect(() => {
      probe.viewports.push(props.initialViewport);
    }, [props.initialViewport]);

    const select = useEditor((state) => state.select);

    return (
      <div data-testid="canvas" className="react-flow">
        {['e1', 'e2', 'e3', 'e4', 'e5', 'e6'].map((id) => (
          <button
            key={id}
            data-testid={`pick-${id}`}
            onClick={() => select({ nodes: [], edges: [id] })}
          >
            {id}
          </button>
        ))}
        <button
          data-testid="pick-e2-e3"
          onClick={() => select({ nodes: [], edges: ['e2', 'e3'] })}
        />
        <button
          data-testid="pick-e1-e4"
          onClick={() => select({ nodes: [], edges: ['e1', 'e4'] })}
        />
        <button
          data-testid="pick-e1-e2-e3"
          onClick={() => select({ nodes: [], edges: ['e1', 'e2', 'e3'] })}
        />
        <button data-testid="pick-a-e1" onClick={() => select({ nodes: ['a'], edges: ['e1'] })} />
      </div>
    );
  }

  return {
    ...original,
    Canvas,
    useCanvasApi: () => ({ ...original.useCanvasApi(), getViewport: () => VIEWPORT }),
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
  probe.viewports = [];
  probe.hasSeenHeldSheet = false;
});

afterEach(cleanup);

interface Options {
  autosave?: boolean;
  /** What lies at the contracts path: a document, a raw text, or nothing. */
  contracts?: ContractsFile | string | null;
  schemas?: number;
}

/** A schema without contracts has no count on its edge either. */
function contractCountOf(contracts: Options['contracts']) {
  return contracts === null ? {} : { contractCount: 1 };
}

function defaultContracts(schemaId: string) {
  return {
    formatVersion: 1,
    schemaId,
    edges: {
      e1: [createHttpEntry('c1')],
      e6: [{ id: 'w1', form: 'websocket', message: { name: 'ping', direction: 'forward' } }],
    },
  } as ContractsFile;
}

/** A, B, Q (a queue), C; e1 http A→B with one contract, e2 and e3 async A→Q and Q→C, e4 http B→C, e5 http A→C. */
async function open({ autosave = false, contracts, schemas = 1 }: Options = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate }),
  );
  const first = unwrap(
    await createSchema({ adapter: storage, project }, 'Alpha', { now: makeOldDate }),
  );

  project = first.project;

  if (schemas > 1) {
    project = unwrap(
      await createSchema({ adapter: storage, project }, 'Beta', { now: makeOldDate }),
    ).project;
  }

  const alphaId = first.schema.id;
  const schema = blankSchema({
    id: alphaId,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'service', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
      { id: 'q', type: 'queue', name: 'Q' },
      { id: 'c', type: 'service', name: 'C' },
    ],
    edges: [
      {
        id: 'e1',
        type: 'http',
        from: { node: 'a' },
        to: { node: 'b' },
        ...contractCountOf(contracts),
      },
      { id: 'e2', type: 'async', from: { node: 'a' }, to: { node: 'q' } },
      { id: 'e3', type: 'async', from: { node: 'q' }, to: { node: 'c' } },
      { id: 'e4', type: 'http', from: { node: 'b' }, to: { node: 'c' } },
      { id: 'e5', type: 'http', from: { node: 'a' }, to: { node: 'c' } },
      { id: 'e6', type: 'websocket', from: { node: 'b' }, to: { node: 'a' } },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, q: { x: 100, y: 100 }, c: { x: 200, y: 0 } },
      edges: Object.fromEntries(
        ['e1', 'e2', 'e3', 'e4', 'e5'].map((id) => [id, { waypoints: [] }]),
      ),
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now: makeOldDate }));
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );
  const given = contracts === undefined ? defaultContracts(alphaId) : contracts;

  if (given !== null) {
    await storage.writeText(
      contractsPath,
      typeof given === 'string' ? given : serializeContracts(given),
    );
  }

  const onBack = vi.fn();

  render(
    <AppContextProvider
      value={fakeAppContext({
        storage,
        settings: { ...fakeAppContext().settings, autosave },
      })}
    >
      <EditorScreen dir={project.dir} onBack={onBack} />
    </AppContextProvider>,
  );
  await screen.findByTestId('title-block');
  const mark = storage.log.length;

  return {
    storage,
    project,
    contractsPath,
    onBack,
    user: userEvent.setup(),
    store: () => probe.store!,
    contractsCalls: (op?: string) =>
      storage.log
        .slice(mark)
        .filter(
          (call) => call.path.includes('.contracts.') && (op === undefined || call.op === op),
        ),
  };
}

function pick(id: string) {
  return fireEvent.click(screen.getByTestId(`pick-${id}`));
}

function entry() {
  return screen.getByTestId('contracts-entry');
}

function sheet() {
  return document.querySelector('.react-flow');
}

/** The title of the contracts view: its h1 reads "Contracts: …". */
function inContracts() {
  return screen.queryByRole('heading', { level: 1, name: /^Contracts:/ });
}

async function enterContracts(id = 'e1') {
  pick(id);
  fireEvent.click(entry());
  await waitFor(() => expect(inContracts()).not.toBeNull());
  await waitFor(() => expect(sheet()).toBeNull());
}

interface TitleEdit {
  value?: string;
  edgeId?: string;
  contractId?: string;
}

function editTitle(
  store: EditorStore,
  { value = 'edited', edgeId = 'e1', contractId = 'c1' }: TitleEdit = {},
) {
  return store.getState().dispatch({
    type: 'setContractValue',
    edgeId,
    contractId,
    path: ['title'],
    value,
  });
}

describe('SessionView: the entry button in the panel (criterion 2)', () => {
  it('shows the number of the index and reads no contracts file before the entry', async () => {
    const world = await open();

    pick('e1');
    expect(entry().getAttribute('aria-label')).toBe('Contracts (1)');
    expect(within(entry()).getByTestId('contracts-entry-count').textContent).toBe('1');
    expect(world.contractsCalls()).toEqual([]);
    // Control: the entry is what reads the file, so the filter is not looking at nothing
    fireEvent.click(entry());
    await waitFor(() => expect(world.contractsCalls('readText').length).toBeGreaterThan(0));
  });

  it('an edge without contracts says 0', async () => {
    await open();
    pick('e4');
    expect(entry().getAttribute('aria-label')).toBe('Contracts (0)');
    expect(within(entry()).getByTestId('contracts-entry-count').textContent).toBe('0');
  });

  it('two Async edges through one queue give the chain button with the names of both ends and the queue', async () => {
    await open();
    pick('e2-e3');
    expect(entry().getAttribute('aria-label')).toBe('Contracts A ⇄ C via Q');
    expect(screen.queryByTestId('contracts-hint')).toBeNull();
  });

  it.each([
    ['two edges that are not a chain', 'e1-e4'],
    ['three edges', 'e1-e2-e3'],
    ['a node and an edge', 'a-e1'],
  ])('%s: the hint of FR-04 and no button', async (_name, id) => {
    await open();
    pick(id);
    expect(screen.getByTestId('contracts-hint').textContent).toContain('Contracts open for one');
    expect(screen.queryByTestId('contracts-entry')).toBeNull();
  });

  it('a blocked file puts "!" on the button, after it was found out in the view', async () => {
    await open({ contracts: '{ not json' });
    await enterContracts();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(entry().getAttribute('aria-label')).toBe('Contracts (1): contracts file unavailable');
    expect(within(entry()).getByTestId('contracts-entry-count').textContent).toBe('!');
  });
});

describe('SessionView: the two views (criterion 1)', () => {
  it('the left column, which stands above the session, is not in the contracts view (SSD-924)', async () => {
    await open();
    const column = () => screen.queryAllByTestId('create-schema');

    expect(column()).toHaveLength(1);
    // The sheet is held hidden for one more task: its top bar must not be drawn beside the one of the view
    let most = 0;
    const watch = new MutationObserver(() => {
      most = Math.max(most, screen.queryAllByTestId('btn-back').length);
    });

    watch.observe(document.body, { childList: true, subtree: true });
    await enterContracts();
    watch.disconnect();
    expect(most).toBe(1);
    await waitFor(() => expect(column()).toHaveLength(0));
    expect(screen.getAllByTestId('btn-back')).toHaveLength(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(inContracts()).toBeNull());
    expect(column()).toHaveLength(1);
    expect(screen.getAllByTestId('btn-back')).toHaveLength(1);
  });

  it('the contracts view has no sheet; the sheet is taken down a task after the view is shown (Р-01)', async () => {
    await open();
    pick('e1');
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      const flow = sheet();

      if (flow === null) {
        seen.push(inContracts() === null ? 'none' : 'view');
      } else if (flow.closest('[hidden]') !== null) {
        seen.push(inContracts() === null ? 'held' : 'view+held');
      }
    });

    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    fireEvent.click(entry());
    await waitFor(() => expect(sheet()).toBeNull());
    observer.disconnect();
    expect(inContracts()).not.toBeNull();
    expect(document.querySelector('[data-testid="canvas"]')).toBeNull();
    // The view was on the screen while the sheet was still there, hidden: two tasks, not one
    expect(seen).toContain('view+held');
    expect(seen.indexOf('view+held')).toBeLessThan(seen.lastIndexOf('view'));
  });

  it('the way back draws the sheet with the view it had and the edge selected; the contracts are let go; the button has the focus', async () => {
    const world = await open();

    await enterContracts();
    expect(world.store().getState().contracts.kind).toBe('ready');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(inContracts()).toBeNull();
    expect(probe.viewports.at(-1)).toEqual(VIEWPORT);
    expect(world.store().getState().selection).toEqual({ nodes: [], edges: ['e1'] });
    expect(world.store().getState().contracts.kind).toBe('unloaded');
    await waitFor(() => expect(document.activeElement).toBe(entry()));
  });

  it('entering twice at once enters once', async () => {
    const world = await open();

    pick('e1');
    fireEvent.click(entry());
    fireEvent.click(entry());
    await waitFor(() => expect(inContracts()).not.toBeNull());
    expect(world.contractsCalls('readText')).toHaveLength(1);
  });

  it('a chain opens the view for both edges, and the way back selects both', async () => {
    const world = await open();

    await enterContracts('e2-e3');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(world.store().getState().selection.edges).toEqual(['e2', 'e3']);
  });

  it('the keys of the sheet are not taken in the contracts view: zoom and select all are left to the system', async () => {
    await open();
    await enterContracts();

    for (const init of [
      { key: '=', code: 'Equal', ctrlKey: true },
      { key: 'a', code: 'KeyA', ctrlKey: true },
    ]) {
      const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });

      document.body.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
  });

  it('control: the same keys are the sheet’s in the schema view', async () => {
    await open();
    const event = new KeyboardEvent('keydown', {
      key: 'a',
      code: 'KeyA',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });

    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('SessionView: undo and redo in the contracts view (criterion 3)', () => {
  it('a step of the schema is not undone here: the button says so, Ctrl+Z does nothing', async () => {
    const world = await open();

    world
      .store()
      .getState()
      .dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 5, y: 5 }] });
    await enterContracts();
    const undo = screen.getByTestId('btn-undo');

    expect(undo.getAttribute('aria-disabled')).toBe('true');
    expect(undo.getAttribute('aria-description')).toContain('The next undo step is on the schema');
    expect((undo as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(undo);
    fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true });
    expect(world.store().getState().canUndo).toBe(true);
    expect(world.store().getState().schema.layout.nodes['a']).toEqual({ x: 5, y: 5 });
  });

  it('a step of the selection is undone by the button and by Ctrl+Z, and redone by Ctrl+Y', async () => {
    const world = await open();

    await enterContracts();
    act(() => editTitle(world.store()));
    const undo = screen.getByTestId('btn-undo');

    expect(undo.getAttribute('aria-disabled')).toBeNull();
    expect(undo.getAttribute('aria-description')).toBeNull();
    fireEvent.click(undo);
    expect(world.store().getState().canUndo).toBe(false);
    expect(world.store().getState().canRedo).toBe(true);
    fireEvent.keyDown(document.body, { key: 'y', code: 'KeyY', ctrlKey: true });
    expect(world.store().getState().canRedo).toBe(false);
    fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true });
    expect(world.store().getState().canUndo).toBe(false);
  });

  it('a step on another edge is not undone from this edge’s view', async () => {
    const world = await open();

    await enterContracts('e4');
    act(() => editTitle(world.store()));
    expect(screen.getByTestId('btn-undo').getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true });
    expect(world.store().getState().canUndo).toBe(true);
  });

  it('in the schema view the undo of a contracts step says what it undid (FR-85)', async () => {
    const world = await open();

    await enterContracts();
    act(() => editTitle(world.store()));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(screen.getByTestId('frame-status').textContent).toBe('');
    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(screen.getByTestId('frame-status').textContent).toBe('Undone: contracts edit A → B');
    fireEvent.click(screen.getByTestId('btn-redo'));
    expect(screen.getByTestId('frame-status').textContent).toBe('Redone: contracts edit A → B');
  });

  it('the message of a WebSocket edge reads with the two-way arrow, as the path of FR-05 does (FR-85)', async () => {
    const world = await open();

    await enterContracts('e6');
    act(() =>
      world
        .store()
        .getState()
        .dispatch({
          type: 'setContractValue',
          edgeId: 'e6',
          contractId: 'w1',
          path: ['message', 'name'],
          value: 'pong',
        }),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(sheet()).not.toBeNull());
    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(screen.getByTestId('frame-status').textContent).toBe('Undone: contracts edit B ↔ A');
    fireEvent.click(screen.getByTestId('btn-redo'));
    expect(screen.getByTestId('frame-status').textContent).toBe('Redone: contracts edit B ↔ A');
  });

  it('in the schema view the undo of a step of the schema says nothing', async () => {
    const world = await open();

    act(() =>
      world
        .store()
        .getState()
        .dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 5, y: 5 }] }),
    );
    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(world.store().getState().canUndo).toBe(false);
    expect(screen.getByTestId('frame-status').textContent).toBe('');
  });
});

describe('SessionView: leaving with unsaved contracts (criterion 4)', () => {
  const answer = (which: 'save' | 'discard' | 'cancel') =>
    fireEvent.click(screen.getByTestId(`leave-${which}`));

  it('autosave off, "to the projects": the question of the schema; "Don’t save" drops both parts', async () => {
    const world = await open();

    await enterContracts();
    act(() => editTitle(world.store()));
    fireEvent.click(screen.getByTestId('btn-back'));
    await screen.findByTestId('leave-dialog');
    expect(world.onBack).not.toHaveBeenCalled();
    answer('discard');
    await waitFor(() => expect(world.onBack).toHaveBeenCalledTimes(1));
    expect(world.contractsCalls('writeText')).toEqual([]);
    expect(
      JSON.parse(await world.storage.readText(world.contractsPath)).edges.e1[0].title,
    ).toBeUndefined();
  });

  it('"Save" writes the contracts and goes', async () => {
    const world = await open();

    await enterContracts();
    act(() => editTitle(world.store()));
    fireEvent.click(screen.getByTestId('btn-back'));
    await screen.findByTestId('leave-dialog');
    answer('save');
    await waitFor(() => expect(world.onBack).toHaveBeenCalledTimes(1));
    expect(JSON.parse(await world.storage.readText(world.contractsPath)).edges.e1[0].title).toBe(
      'edited',
    );
  });

  it('"Cancel" stays in the view with the edit', async () => {
    const world = await open();

    await enterContracts();
    act(() => editTitle(world.store()));
    fireEvent.click(screen.getByTestId('btn-back'));
    await screen.findByTestId('leave-dialog');
    answer('cancel');
    expect(world.onBack).not.toHaveBeenCalled();
    expect(inContracts()).not.toBeNull();
    expect(world.store().getState().hasUnsavedContracts).toBe(true);
  });

  it('autosave on: no question, both parts are written and it goes (С-15)', async () => {
    const world = await open({ autosave: true });

    await enterContracts();
    act(() => editTitle(world.store()));
    fireEvent.click(screen.getByTestId('btn-back'));
    await waitFor(() => expect(world.onBack).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('leave-dialog')).toBeNull();
    expect(JSON.parse(await world.storage.readText(world.contractsPath)).edges.e1[0].title).toBe(
      'edited',
    );
  });

  it('an open question about nothing else: with no edit there is no question', async () => {
    const world = await open();

    await enterContracts();
    fireEvent.click(screen.getByTestId('btn-back'));
    await waitFor(() => expect(world.onBack).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('leave-dialog')).toBeNull();
  });

  it('a switch of the schema after a contracts edit asks the same; "Don’t save" opens the other', async () => {
    const world = await open({ schemas: 2 });

    await enterContracts();
    act(() => editTitle(world.store()));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(sheet()).not.toBeNull());
    const beta = screen
      .getAllByTestId('schema-item')
      .find((element) => element.textContent?.includes('Beta'))!;

    fireEvent.click(within(beta).getAllByRole('button')[0]!);
    await screen.findByTestId('leave-dialog');
    answer('discard');
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId('schema-item')
          .find((element) => element.getAttribute('data-active') === 'true')?.textContent,
      ).toContain('Beta'),
    );
    expect(world.contractsCalls('writeText')).toEqual([]);
    // The other schema starts from the schema view
    expect(inContracts()).toBeNull();
    expect(sheet()).not.toBeNull();
  });
});

describe('SessionView: alerts of the frame (criterion 5)', () => {
  it('a failed write of the contracts shows in the contracts view and in the schema view; the view stays', async () => {
    const world = await open();

    await enterContracts();
    act(() => editTitle(world.store()));
    world.storage.failOn('writeText', {
      match: (path) => path.endsWith('.contracts.json'),
      times: Infinity,
      error: new Error('disk full'),
    });
    fireEvent.click(screen.getByTestId('btn-save'));
    const alert = await screen.findByText(/Could not save the diagram's contracts\./);

    expect(alert).toBeTruthy();
    expect(inContracts()).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(screen.getByText(/Could not save the diagram's contracts\./)).toBeTruthy();
  });

  it('a failed write of the schema in the contracts view has the text of the schema', async () => {
    const world = await open();

    await enterContracts();
    act(() =>
      world
        .store()
        .getState()
        .dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 5, y: 5 }] }),
    );
    world.storage.failOn('writeText', {
      match: (path) => path.includes('/schemas/') && !path.includes('.contracts.'),
      times: Infinity,
      error: new Error('disk full'),
    });
    fireEvent.click(screen.getByTestId('btn-save'));
    expect((await screen.findByText(/Could not save the diagram\./)).textContent).toBeTruthy();
    expect(screen.queryByText(/Could not save the diagram's contracts\./)).toBeNull();
  });

  it('the message about the copy of the file that appeared comes once, in the view, with a way to close it', async () => {
    const world = await open({ contracts: null });

    await enterContracts('e4');
    // The file appears after it was read as absent
    await world.storage.writeText(
      world.contractsPath,
      serializeContracts({ formatVersion: 1, schemaId: 'x', edges: {} } as ContractsFile),
    );
    act(() =>
      world
        .store()
        .getState()
        .dispatch({
          type: 'addContract',
          edgeId: 'e4',
          contract: createHttpEntry('n1') as never,
        }),
    );
    fireEvent.click(screen.getByTestId('btn-save'));
    const note = await screen.findByText(/Another file was in place of the contracts file/);

    expect(note.textContent).toContain('/p/chat/schemas/');
    fireEvent.click(within(note.closest('[role="status"]') as HTMLElement).getByRole('button'));
    expect(screen.queryByText(/Another file was in place of the contracts file/)).toBeNull();
    // A second write of the same session does not say it again
    act(() => editTitle(world.store(), { value: 'again', edgeId: 'e4', contractId: 'n1' }));
    fireEvent.click(screen.getByTestId('btn-save'));
    await waitFor(() => expect(world.store().getState().hasUnsavedContracts).toBe(false));
    expect(screen.queryByText(/Another file was in place of the contracts file/)).toBeNull();
  });
});
