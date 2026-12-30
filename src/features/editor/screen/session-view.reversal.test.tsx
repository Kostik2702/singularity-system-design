import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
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
import { isContractsPath } from '@/storage/testing/paths';
import { EditorScreen } from './editor-screen';
import { pressRedoKeys, pressUndoKeys, isSheetUp, enterContractsView } from './test-support';

const probe: { store: EditorStore | null } = { store: null };

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  function Canvas() {
    const select = useEditor((state) => state.select);

    return (
      <div data-testid="canvas" className="react-flow">
        {['e1', 'e4'].map((id) => (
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

beforeAll(() => initI18n('ru'));

beforeEach(() => {
  probe.store = null;
});

afterEach(cleanup);

async function open() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate }),
  );
  const first = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Alpha', { now: makeOldDate }),
  );
  const schema = blankSchema({
    id: first.schema.id,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'service', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
      { id: 'c', type: 'service', name: 'C' },
    ],
    edges: [
      { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 1 },
      { id: 'e4', type: 'http', from: { node: 'b' }, to: { node: 'c' } },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 200, y: 0 } },
      edges: { e1: { waypoints: [] }, e4: { waypoints: [] } },
    },
  });
  const project = unwrap(
    await saveSchema({ adapter: storage, project: first.project }, schema, { now: makeOldDate }),
  );
  const file: ContractsFile = {
    formatVersion: 1,
    schemaId: first.schema.id,
    edges: {
      e1: [{ id: 'c1', form: 'http', method: 'GET', path: '/x', responsibility: { from: 'A' } }],
    },
  } as ContractsFile;

  await storage.writeText(
    storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file)),
    serializeContracts(file),
  );
  render(
    <AppContextProvider value={fakeAppContext({ storage })}>
      <EditorScreen dir={project.dir} onBack={vi.fn()} />
    </AppContextProvider>,
  );
  await screen.findByTestId('title-block');
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );

  return { storage, contractsPath };
}

function reverseButton() {
  return screen.getByTestId('inspector-reverse');
}

function reverseButtonState() {
  const button = reverseButton();

  return {
    busy: button.getAttribute('aria-busy'),
    disabled: button.getAttribute('aria-disabled'),
  };
}

function nameOfSchemaA() {
  return probe.store!.getState().schema.nodes.find((node) => node.id === 'a')!.name;
}

function fromOfE1() {
  return probe.store!.getState().schema.edges.find((edge) => edge.id === 'e1')!.from.node;
}

/** A step of the schema in the history, then "Reverse" on e1 with the read of the contracts parked. */
async function reverseWithReadParked() {
  const world = await open();

  act(() => {
    probe.store!.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Z' } });
  });

  const held = world.storage.hold('readText', isContractsPath);

  fireEvent.click(screen.getByTestId('pick-e1'));
  fireEvent.click(reverseButton());
  await held.reached;

  return { ...world, held };
}

/** Reverses the edge in the contracts view (the contracts are read there), then goes back to the schema view. */
async function reverseThroughView(id: string) {
  fireEvent.click(screen.getByTestId(`pick-${id}`));
  fireEvent.click(screen.getByTestId('contracts-entry'));
  // As the neighbours do: the view is up (its heading) and the sheet is taken down before any key is sent to it
  await waitFor(() =>
    expect(screen.queryByRole('heading', { level: 1, name: /^Контракты:/ })).not.toBeNull(),
  );
  await waitFor(() => expect(document.querySelector('.react-flow')).toBeNull());
  await waitFor(() => expect(probe.store!.getState().contracts.kind).toBe('ready'));
  let result: unknown;

  act(() => {
    result = probe.store!.getState().dispatch({ type: 'reverseEdge', id } as never);
  });

  expect(result).toMatchObject({ ok: true });
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(document.querySelector('.react-flow')).not.toBeNull());
}

function status() {
  return screen.getByTestId('frame-status').textContent;
}

describe('SessionView: undo and redo of the reversal of an edge (FR-85)', () => {
  it('the undo says "back to" the arrow it returned, the redo "now" the arrow it made', async () => {
    await open();
    await reverseThroughView('e1');
    expect(probe.store!.getState().undoScope).toEqual({ kind: 'reversal', edges: ['e1'] });
    expect(status()).toBe('');
    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(status()).toBe('Отменено: разворот связи, снова A → B');
    fireEvent.click(screen.getByTestId('btn-redo'));
    expect(status()).toBe('Повторено: разворот связи, теперь B → A');
  });

  it('a reversal of an edge with no contracts is a step of the schema: its undo says nothing', async () => {
    await open();
    await reverseThroughView('e4');
    expect(probe.store!.getState().undoScope).toMatchObject({ kind: 'schema' });
    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(probe.store!.getState().canUndo).toBe(false);
    expect(status()).toBe('');
  });
});

describe('SessionView: the history stays still while a reversal waits for the contracts (SSD-753)', () => {
  it('contracts view: keys and buttons move nothing; the reversal is the top step after the read', async () => {
    const { storage, contractsPath, held } = await reverseWithReadParked();
    const before = await storage.readText(contractsPath);

    await enterContractsView();
    const schema = probe.store!.getState().schema;

    pressUndoKeys();
    pressRedoKeys();
    fireEvent.click(screen.getByTestId('btn-undo'));
    fireEvent.click(screen.getByTestId('btn-redo'));
    expect(probe.store!.getState().schema).toBe(schema);
    expect(probe.store!.getState().canUndo).toBe(true);
    expect(probe.store!.getState().canRedo).toBe(false);
    expect(await storage.readText(contractsPath)).toBe(before);

    await act(async () => held.release());
    await waitFor(() => expect(fromOfE1()).toBe('b'));
    expect(probe.store!.getState().undoScope).toEqual({ kind: 'reversal', edges: ['e1'] });
    expect(nameOfSchemaA()).toBe('Z');
  });

  it('back on the schema during the read: the button is busy, no second reversal, undo does nothing', async () => {
    const { storage, held } = await reverseWithReadParked();

    await enterContractsView();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(isSheetUp()).toBe(true));

    expect(reverseButtonState()).toEqual({ busy: 'true', disabled: 'true' });
    fireEvent.click(reverseButton());
    pressUndoKeys();
    fireEvent.click(screen.getByTestId('btn-undo'));
    const { canRedo } = probe.store!.getState();

    expect({ name: nameOfSchemaA(), canRedo, status: status() }).toEqual({
      name: 'Z',
      canRedo: false,
      status: '',
    });

    await act(async () => held.release());
    await waitFor(() => expect(reverseButton().getAttribute('aria-busy')).toBeNull());
    expect(reverseButton().getAttribute('aria-disabled')).toBeNull();
    expect(fromOfE1()).toBe('b');
    expect(
      storage.log.filter((call) => call.op === 'readText' && isContractsPath(call.path)),
    ).toHaveLength(1);
    // One reversal on top of the step of the schema
    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(fromOfE1()).toBe('a');
    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(nameOfSchemaA()).toBe('A');
    expect(probe.store!.getState().canUndo).toBe(false);
  });

  // Why no step of the contracts can be undone in the view during a wait: such a step keeps the document held
  it('a step of the contracts in the history keeps the document: the reversal does not wait', async () => {
    const { storage } = await open();

    fireEvent.click(screen.getByTestId('pick-e1'));
    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() => expect(probe.store!.getState().contracts.kind).toBe('ready'));
    await waitFor(() => expect(isSheetUp()).toBe(false));

    act(() => {
      probe.store!.getState().dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'c1' });
    });

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(isSheetUp()).toBe(true));
    expect(probe.store!.getState().contracts.kind).toBe('ready');
    const reads = storage.log.length;

    fireEvent.click(reverseButton());
    expect(reverseButton().getAttribute('aria-busy')).toBeNull();
    expect(fromOfE1()).toBe('b');
    expect(
      storage.log
        .slice(reads)
        .filter((call) => call.op === 'readText' && isContractsPath(call.path)),
    ).toEqual([]);
  });
});
