// SSD-753: the code of the contracts part fails to load while a reversal waits for it and the user enters the
// contracts view: the sheet stays, the refusal is on the screen, the button is free again.
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import { EditorProvider, useEditor } from '../../../src/editor';
import { initI18n } from '../../../src/i18n';
import { blankSchema } from '../../../src/model/fixtures';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { serializeContracts } from '../../../src/storage/serialization';
import {
  contractsFileOf,
  createProject,
  createSchema,
  saveSchema,
} from '../../../src/storage/projects';
import { unwrap } from '../../../src/storage/testing/results';
import { ScriptedStorage } from '../../../src/storage/testing/scripted-storage';
import { AppContextProvider } from '../../../src/features/app-context';
import { fakeAppContext } from '../../../src/features/app-context/test-support';
import { EditorScreen } from '../../../src/features/editor/screen/editor-screen';

// far above any real load of a lazy chunk, and under the limit of a test: an event that never comes still says so
const WAIT_LIMIT_MS = 15_000;

configure({ asyncUtilTimeout: WAIT_LIMIT_MS });
vi.setConfig({ testTimeout: 60_000 });

const probe: { store: EditorStore | null } = { store: null };

vi.mock('../../../src/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/canvas')>();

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
vi.mock('../../../src/editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/editor')>();

  return {
    ...original,
    EditorProvider: (props: Parameters<typeof EditorProvider>[0]) => {
      probe.store = props.store;

      return original.EditorProvider(props);
    },
  };
});

const chunk = vi.hoisted(() => ({ fail: false, gate: Promise.resolve() }));

vi.mock('../../../src/features/editor/screen/session-contracts', async (importOriginal) => {
  if (chunk.fail) {
    await chunk.gate;

    throw new Error('chunk failed');
  }

  return importOriginal();
});
beforeAll(() => initI18n('ru'));
beforeEach(() => {
  probe.store = null;
});
afterEach(cleanup);

const NOW = () => new Date(2020, 0, 2, 12);

async function open() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(await createProject(storage, '/p', 'Chat', { now: NOW }));
  const first = unwrap(await createSchema(storage, created, 'Alpha', { now: NOW }));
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
  const project = unwrap(await saveSchema(storage, first.project, schema, { now: NOW }));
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
  const app = (
    <AppContextProvider value={fakeAppContext({ storage })}>
      <EditorScreen dir={project.dir} onBack={vi.fn()} />
    </AppContextProvider>
  );

  render(app);
  await screen.findByTestId('title-block');
}

const reverseButton = () => screen.getByTestId('inspector-reverse');
const sheetUp = () => document.querySelector('.react-flow') !== null;
const nameOfA = () => probe.store!.getState().schema.nodes.find((n) => n.id === 'a')!.name;
const fromOfE1 = () => probe.store!.getState().schema.edges.find((e) => e.id === 'e1')!.from.node;
const pressUndo = () => fireEvent.keyDown(document, { key: 'z', code: 'KeyZ', ctrlKey: true });
const pressRedo = () =>
  fireEvent.keyDown(document, { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true });

const text = () => document.body.textContent ?? '';

it('SessionView: the chunk of the contracts fails while the user enters the view during a reversal', async () => {
  let go!: () => void;

  chunk.gate = new Promise<void>((r) => (go = r));
  chunk.fail = true;
  // the rest of the code of the view is here already: only the chunk that waits can keep the sheet up
  await Promise.all([
    import('../../../src/features/editor/screen/contracts-branch'),
    import('../../../src/features/contracts'),
  ]);
  await open();
  act(() => {
    probe.store!.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Z' } });
  });
  fireEvent.click(screen.getByTestId('pick-e1'));
  fireEvent.click(reverseButton());
  expect(reverseButton().getAttribute('aria-busy')).toBe('true');
  fireEvent.click(screen.getByTestId('contracts-entry'));
  await act(async () => void (await new Promise((r) => setTimeout(r, 100))));
  // the view cannot open before the chunk: the sheet that waits is never taken down
  expect(sheetUp()).toBe(true);
  expect(screen.queryByTestId('contracts-pending')).toBeNull();
  pressUndo();
  expect(nameOfA()).toBe('Z'); // before the redo: an undo that got through would be hidden by it
  pressRedo();
  expect(nameOfA()).toBe('Z');
  await act(async () => go());
  await waitFor(() => {
    expect(text()).toMatch(/Изменение не применено/);
    expect(reverseButton().getAttribute('aria-busy')).toBeNull();
  });
  // nothing was applied: a late application still has the pause to show itself
  await act(async () => void (await new Promise((r) => setTimeout(r, 100))));
  expect(fromOfE1()).toBe('a');
  chunk.fail = false;
  fireEvent.click(reverseButton());
  // the first real load of the chunk
  await waitFor(() => expect(fromOfE1()).toBe('b'));
});
