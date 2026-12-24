// SSD-753: a reversal waits for the contracts while the user goes to the contracts view and back, changes the schema or
// leaves: the history stays still, one reversal is made, and the wait always ends (success, refusal, null, exception).
import { StrictMode } from 'react';
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorProvider, useEditor, type EditorStore } from '../../../src/editor';
import { initI18n } from '../../../src/i18n';
import type { ContractsFile } from '../../../src/model/contracts';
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

type With = (run: (phase: never) => unknown) => Promise<unknown>;
// `last`: the promise of the latest wait of a reversal, as the screen got it
const loader: { override: With | null; last: Promise<unknown> | null } = {
  override: null,
  last: null,
};
vi.mock('../../../src/features/editor/screen/lazy-session-contracts', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('../../../src/features/editor/screen/lazy-session-contracts')
    >();
  return {
    ...original,
    createLazySessionContracts: (o: never) => {
      const parts = original.createLazySessionContracts(o);
      const real = parts.contracts.withContracts;
      parts.contracts.withContracts = ((run: never) =>
        (loader.last = loader.override ? loader.override(run) : real(run))) as never;
      return parts;
    },
  };
});

beforeAll(() => initI18n('ru'));
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  probe.store = null;
  loader.override = null;
  loader.last = null;
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  errors.mockRestore();
});

const NOW = () => new Date(2020, 0, 2, 12);

async function open(strict = false, cText?: string) {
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
  const p1 = unwrap(await saveSchema(storage, first.project, schema, { now: NOW }));
  const second = unwrap(await createSchema(storage, p1, 'Beta', { now: NOW }));
  const project = unwrap(
    await saveSchema(
      storage,
      second.project,
      blankSchema({
        id: second.schema.id,
        name: 'Beta',
        nodes: [
          { id: 'a', type: 'service', name: 'BA' },
          { id: 'b', type: 'service', name: 'BB' },
        ],
        edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
        layout: {
          nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
          edges: { e1: { waypoints: [] } },
        },
      }),
      { now: NOW },
    ),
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
    cText ?? serializeContracts(file),
  );
  const app = (
    <AppContextProvider value={fakeAppContext({ storage })}>
      <EditorScreen dir={project.dir} onBack={vi.fn()} />
    </AppContextProvider>
  );
  const { unmount } = render(strict ? <StrictMode>{app}</StrictMode> : app);
  await screen.findByTestId('title-block');
  const cPath = storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file));
  return { storage, cPath, unmount };
}

const isC = (path: string) => path.endsWith('.contracts.json');
const reverseButton = () => screen.getByTestId('inspector-reverse');
const sheetUp = () => document.querySelector('.react-flow') !== null;
const nameOfA = () => probe.store!.getState().schema.nodes.find((n) => n.id === 'a')!.name;
const fromOfE1 = () => probe.store!.getState().schema.edges.find((e) => e.id === 'e1')!.from.node;
const pressUndo = () => fireEvent.keyDown(document, { key: 'z', code: 'KeyZ', ctrlKey: true });
const pressRedo = () =>
  fireEvent.keyDown(document, { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true });

/** A step of the schema in the history, then "Reverse" on e1 with the read of the contracts parked. */
async function reverseWithReadParked(strict = false, cText?: string) {
  const world = await open(strict, cText);
  act(() => {
    probe.store!.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Z' } });
  });
  const held = world.storage.hold('readText', isC);
  fireEvent.click(screen.getByTestId('pick-e1'));
  fireEvent.click(reverseButton());
  await held.reached;
  return { ...world, held };
}

async function enterContracts() {
  fireEvent.click(screen.getByTestId('contracts-entry'));
  await waitFor(() => expect(screen.queryByTestId('contracts-pending')).not.toBeNull());
  await waitFor(() => expect(sheetUp()).toBe(false));
}

const back = async () => {
  // the key is heard only once the feature is mounted (first load of its chunk)
  await waitFor(() => {
    if (!sheetUp()) fireEvent.keyDown(document, { key: 'Escape' });
    expect(sheetUp()).toBe(true);
  });
};
const status = () => screen.getByTestId('frame-status').textContent;
const pressY = () => fireEvent.keyDown(document, { key: 'y', code: 'KeyY', ctrlKey: true });
const busy = () => [
  reverseButton().getAttribute('aria-busy'),
  reverseButton().getAttribute('aria-disabled'),
];
const FREE = [null, null];
const BUSY = ['true', 'true'];
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const text = () => document.body.textContent ?? '';
/** The wait of that reversal is over: what must not happen after it is looked at only then. */
async function waitOver(wait: Promise<unknown>) {
  let over = false;
  const done = () => void (over = true);
  void wait.then(done, done);
  await waitFor(() => expect(over, 'the wait of the reversal is over').toBe(true));
}
const reads = (s: ScriptedStorage) =>
  s.log.filter((c) => c.op === 'readText' && isC(c.path)).length;
const setName = (name: string) =>
  act(
    () => void probe.store!.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name } }),
  );

/** Everything the user has to move the history or start a second reversal. */
function pushEverything() {
  pressUndo();
  pressRedo();
  pressY();
  fireEvent.click(screen.getByTestId('btn-undo'));
  fireEvent.click(screen.getByTestId('btn-redo'));
}

describe('SessionView: back on the schema while the contracts are read', () => {
  it.each([false, true])(
    'strict=%s: any edge busy, history still, one reversal after',
    async (strict) => {
      const { storage, cPath, held } = await reverseWithReadParked(strict);
      const c = await storage.inner.readText(cPath);
      await enterContracts();
      pushEverything();
      await back();
      const schema = probe.store!.getState().schema;
      expect(busy()).toEqual(BUSY);
      fireEvent.click(screen.getByTestId('pick-e4'));
      expect(busy()).toEqual(BUSY);
      fireEvent.click(reverseButton());
      fireEvent.click(screen.getByTestId('pick-e1'));
      fireEvent.click(reverseButton());
      pushEverything();
      expect(probe.store!.getState().schema).toBe(schema);
      expect(status()).toBe('');
      expect(await storage.inner.readText(cPath)).toBe(c);
      // round trip once more: still one gate
      await enterContracts();
      await back();
      expect(busy()).toEqual(BUSY);
      await act(async () => held.release());
      await waitFor(() => expect(busy()).toEqual(FREE));
      expect(reads(storage)).toBe(1);
      expect(fromOfE1()).toBe('b');
      pressUndo();
      expect(fromOfE1()).toBe('a');
      pressY();
      expect(fromOfE1()).toBe('b');
      pressUndo();
      pressUndo();
      expect(nameOfA()).toBe('A');
      expect(probe.store!.getState().canUndo).toBe(false);
      expect(errors.mock.calls).toEqual([]);
    },
  );

  it('a redo step waiting in the history is not taken during the wait', async () => {
    const world = await open();
    setName('Z');
    pressUndo();
    expect(probe.store!.getState().canRedo).toBe(true);
    const held = world.storage.hold('readText', isC);
    fireEvent.click(screen.getByTestId('pick-e1'));
    fireEvent.click(reverseButton());
    await held.reached;
    await enterContracts();
    await back();
    pressRedo();
    pressY();
    fireEvent.click(screen.getByTestId('btn-redo'));
    expect(nameOfA()).toBe('A');
    expect(probe.store!.getState().canRedo).toBe(true);
    await act(async () => held.release());
    await waitFor(() => expect(fromOfE1()).toBe('b'));
    expect(busy()).toEqual(FREE);
  });
});

const NEWER = JSON.stringify({ formatVersion: 999, schemaId: 'x', edges: {} });
describe('SessionView: a refusal after the round trip frees the button and gives the reason', () => {
  const cases = [
    ['corrupt', '{ not json', false, /Связь не развёрнута: файл контрактов/],
    ['newer', NEWER, false, /более новой версией/],
    ['io', undefined, true, /Связь не развёрнута: файл контрактов/],
  ] as const;
  for (const where of ['schema', 'contracts'] as const)
    it.each(cases)(`%s, the read ends in the ${where} view`, async (_n, c, fail, message) => {
      const { storage, cPath, held } = await reverseWithReadParked(false, c);
      const before = await storage.inner.readText(cPath);
      await enterContracts();
      if (where === 'schema') await back();
      expect(text()).not.toMatch(message);
      await act(async () => (fail ? held.fail() : held.release()));
      if (where === 'contracts') {
        await waitFor(() => expect(text()).toMatch(message));
        await back();
      }
      await waitFor(() => expect(busy()).toEqual(FREE));
      expect(text()).toMatch(message);
      expect(fromOfE1()).toBe('a');
      expect(await storage.inner.readText(cPath)).toBe(before);
      expect(probe.store!.getState().canRedo).toBe(false);
      pressUndo();
      expect(nameOfA()).toBe('A');
      expect(probe.store!.getState().canUndo).toBe(false);
      expect(errors.mock.calls).toEqual([]);
    });
});

describe('SessionView: the read gives no result or throws', () => {
  async function parked() {
    let done!: { resolve(v: unknown): void; reject(e: Error): void };
    loader.override = () =>
      new Promise((resolve, reject) => {
        done = { resolve, reject };
      });
    await open();
    setName('Z');
    fireEvent.click(screen.getByTestId('pick-e1'));
    fireEvent.click(reverseButton());
    expect(busy()).toEqual(BUSY);
    return done;
  }
  const free = async () => {
    await waitFor(() => expect(busy()).toEqual(FREE));
    loader.override = null;
    fireEvent.click(reverseButton());
    await waitFor(() => expect(fromOfE1()).toBe('b'));
  };
  it('null without leaving the schema: said, the button is free', async () => {
    const done = await parked();
    await act(async () => done.resolve(null));
    expect(text()).toMatch(/Изменение не применено/);
    await free();
  });
  it('null after the round trip: the button is free and the next reversal goes through', async () => {
    const done = await parked();
    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() => expect(sheetUp()).toBe(false));
    await back();
    expect(busy()).toEqual(BUSY);
    await act(async () => done.resolve(null));
    await free();
  });
  it.each([false, true])(
    'an exception, round trip=%s: the button is free and the next reversal goes through',
    async (trip) => {
      const seen: unknown[] = [];
      const on = (e: unknown) => seen.push(e);
      process.on('unhandledRejection', on);
      try {
        const done = await parked();
        if (trip) {
          fireEvent.click(screen.getByTestId('contracts-entry'));
          await waitFor(() => expect(sheetUp()).toBe(false));
          await back();
          expect(busy()).toEqual(BUSY);
        }
        await act(async () => done.reject(new Error('boom')));
        await free();
        await settle();
        // nothing but the exception itself
        expect(seen.filter((e) => (e as Error).message !== 'boom')).toEqual([]);
      } finally {
        process.off('unhandledRejection', on);
      }
    },
  );
});

describe('SessionView: the schema is switched or the screen is unmounted during the read', () => {
  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])('strict=%s, trip=%s: switch during the wait', async (strict, trip) => {
    const { storage, cPath, held } = await reverseWithReadParked(strict);
    const wait = loader.last!;
    const c = await storage.inner.readText(cPath);
    if (trip) {
      await enterContracts();
      await back();
    }
    const old = probe.store;
    fireEvent.click(screen.getByText('Beta'));
    await waitFor(() => expect(nameOfA()).toBe('BA'));
    expect(probe.store).not.toBe(old);
    fireEvent.click(screen.getByTestId('pick-e1'));
    expect(busy()).toEqual(FREE);
    setName('BZ');
    pressUndo();
    expect(nameOfA()).toBe('BA');
    await act(async () => held.release());
    await waitOver(wait);
    await settle();
    expect(fromOfE1()).toBe('a');
    expect(busy()).toEqual(FREE);
    expect(text()).not.toMatch(/не применено|не развёрнута/);
    expect(await storage.inner.readText(cPath)).toBe(c);
    fireEvent.click(reverseButton());
    await waitFor(() => expect(fromOfE1()).toBe('b'));
    expect(errors.mock.calls).toEqual([]);
  });
  it.each(['schema', 'contracts'])('unmount in the %s view', async (where) => {
    const { held, unmount } = await reverseWithReadParked();
    const wait = loader.last!;
    if (where === 'contracts') await enterContracts();
    unmount();
    held.release();
    await waitOver(wait);
    await settle();
    expect(errors.mock.calls).toEqual([]);
  });
});

describe('SessionView: with nothing to wait for, undo and redo work in the contracts view', () => {
  it('delete, Undo of the announcement, keys, buttons', async () => {
    await open();
    const n = () => {
      const p = probe.store!.getState().contracts;
      return p.kind === 'ready' ? (p.doc.edges['e1'] ?? []).length : null;
    };
    fireEvent.click(screen.getByTestId('pick-e1'));
    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() => expect(sheetUp()).toBe(false));
    const del = () => screen.findByRole('button', { name: 'Удалить контракт' });
    fireEvent.click(await del());
    expect(n()).toBe(0);
    const undoButtons = await screen.findAllByRole('button', { name: 'Отменить' });
    const inStatus = undoButtons.filter((b) => b.getAttribute('data-testid') !== 'btn-undo');
    expect(inStatus).toHaveLength(1);
    fireEvent.click(inStatus[0]!);
    expect(n()).toBe(1);
    pressRedo();
    expect(n()).toBe(0);
    pressUndo();
    expect(n()).toBe(1);
    pressY();
    expect(n()).toBe(0);
    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(n()).toBe(1);
    fireEvent.click(screen.getByTestId('btn-redo'));
    expect(n()).toBe(0);
  });
});
