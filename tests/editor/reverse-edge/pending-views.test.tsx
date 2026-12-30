// A reversal waits for the contracts while the user goes to the contracts view and back, changes the schema or leaves:
// the history stays still, one reversal is made, and the wait always ends (success, refusal, null, exception).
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
import { EditorScreen } from '@/features/editor/screen/editor-screen';

// far above any real load of a lazy chunk, and under the limit of a test: an event that never comes still says so
const WAIT_LIMIT_MS = 15_000;

configure({ asyncUtilTimeout: WAIT_LIMIT_MS });
vi.setConfig({ testTimeout: 60_000 });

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

type With = (run: (phase: never) => unknown) => Promise<unknown>;
// `last`: the promise of the latest wait of a reversal, as the screen got it
const loader: { override: With | null; last: Promise<unknown> | null } = {
  override: null,
  last: null,
};

vi.mock('@/features/editor/screen/lazy-session-contracts', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/features/editor/screen/lazy-session-contracts')>();

  return {
    ...original,
    createLazySessionContracts: (options: never) => {
      const parts = original.createLazySessionContracts(options);
      const real = parts.contracts.withContracts;

      parts.contracts.withContracts = ((run: never) => {
        loader.last = loader.override ? loader.override(run) : real(run);

        return loader.last;
      }) as never;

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

function now() {
  return new Date(2020, 0, 2, 12);
}

async function open(isStrict = false, contractsText?: string) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }, { now }));
  const first = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Alpha', { now }),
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
  const savedProject = unwrap(
    await saveSchema({ adapter: storage, project: first.project }, schema, { now }),
  );
  const second = unwrap(
    await createSchema({ adapter: storage, project: savedProject }, 'Beta', { now }),
  );
  const project = unwrap(
    await saveSchema(
      { adapter: storage, project: second.project },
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
      { now },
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
    contractsText ?? serializeContracts(file),
  );
  const onBack = vi.fn();
  const app = (
    <AppContextProvider value={fakeAppContext({ storage })}>
      <EditorScreen dir={project.dir} onBack={onBack} />
    </AppContextProvider>
  );
  const { unmount } = render(isStrict ? <StrictMode>{app}</StrictMode> : app);

  await screen.findByTestId('title-block');
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );

  return { storage, contractsPath, unmount, onBack };
}

function isContractsPath(path: string) {
  return path.endsWith('.contracts.json');
}

function reverseButton() {
  return screen.getByTestId('inspector-reverse');
}

function sheetUp() {
  return document.querySelector('.react-flow') !== null;
}

function nameOfSchemaA() {
  return probe.store!.getState().schema.nodes.find((node) => node.id === 'a')!.name;
}

function fromOfE1() {
  return probe.store!.getState().schema.edges.find((edge) => edge.id === 'e1')!.from.node;
}

function pressUndo() {
  return fireEvent.keyDown(document, { key: 'z', code: 'KeyZ', ctrlKey: true });
}

function pressRedo() {
  return fireEvent.keyDown(document, { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true });
}

interface ParkedOptions {
  isStrict?: boolean;
  contractsText?: string;
}

/** A step of the schema in the history, then "Reverse" on e1 with the read of the contracts parked. */
async function reverseWithReadParked({ isStrict = false, contractsText }: ParkedOptions = {}) {
  const world = await open(isStrict, contractsText);

  act(() => {
    probe.store!.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Z' } });
  });
  const held = world.storage.hold('readText', isContractsPath);

  fireEvent.click(screen.getByTestId('pick-e1'));
  fireEvent.click(reverseButton());
  await held.reached;

  return { ...world, held };
}

/** "Reverse" and Beta in one task: React has not drawn the wait yet when Beta is pressed. */
async function pressedAtOnce() {
  const world = await open();

  act(() => {
    probe.store!.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Z' } });
  });
  const held = world.storage.hold('readText', isContractsPath);

  fireEvent.click(screen.getByTestId('pick-e1'));
  act(() => {
    reverseButton().click();
    screen.getByText('Beta').click();
  });
  await held.reached;

  return { ...world, held };
}

async function enterContracts() {
  fireEvent.click(screen.getByTestId('contracts-entry'));
  await waitFor(() => expect(screen.queryByTestId('contracts-pending')).not.toBeNull());
  await waitFor(() => expect(sheetUp()).toBe(false));
}

async function back() {
  // the key is heard only once the feature is mounted (first load of its chunk)
  await waitFor(() => {
    if (!sheetUp()) {
      fireEvent.keyDown(document, { key: 'Escape' });
    }

    expect(sheetUp()).toBe(true);
  });
}

function status() {
  return screen.getByTestId('frame-status').textContent;
}

function pressY() {
  return fireEvent.keyDown(document, { key: 'y', code: 'KeyY', ctrlKey: true });
}

function busy() {
  return [reverseButton().getAttribute('aria-busy'), reverseButton().getAttribute('aria-disabled')];
}

const FREE = [null, null];
const BUSY = ['true', 'true'];

function settle() {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

function text() {
  return document.body.textContent ?? '';
}

/** The wait of that reversal is over: what must not happen after it is looked at only then. */
async function waitOver(wait: Promise<unknown>) {
  let isOver = false;
  const done = () => {
    isOver = true;
  };

  void wait.then(done, done);
  await waitFor(() => expect(isOver, 'the wait of the reversal is over').toBe(true));
}

function reads(storage: ScriptedStorage) {
  return storage.log.filter((call) => call.op === 'readText' && isContractsPath(call.path)).length;
}

function setName(name: string) {
  act(() => {
    probe.store!.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name } });
  });
}

/** Everything the user has to move the history or start a second reversal. */
function pushEverything() {
  pressUndo();
  pressRedo();
  pressY();
  fireEvent.click(screen.getByTestId('btn-undo'));
  fireEvent.click(screen.getByTestId('btn-redo'));
}

function expectOneReversalInHistory() {
  pressUndo();
  expect(fromOfE1()).toBe('a');
  pressY();
  expect(fromOfE1()).toBe('b');
  pressUndo();
  pressUndo();
  expect(nameOfSchemaA()).toBe('A');
  expect(probe.store!.getState().canUndo).toBe(false);
}

describe('SessionView: back on the schema while the contracts are read', () => {
  it.each([false, true])(
    'strict=%s: any edge busy, history still, one reversal after',
    async (isStrict) => {
      const { storage, contractsPath, held } = await reverseWithReadParked({ isStrict });
      const contracts = await storage.inner.readText(contractsPath);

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
      expect(await storage.inner.readText(contractsPath)).toBe(contracts);
      // round trip once more: still one gate
      await enterContracts();
      await back();
      expect(busy()).toEqual(BUSY);
      await act(async () => held.release());
      await waitFor(() => expect(busy()).toEqual(FREE));
      expect(reads(storage)).toBe(1);
      expect(fromOfE1()).toBe('b');
      expectOneReversalInHistory();
      expect(errors.mock.calls).toEqual([]);
    },
  );

  it('a redo step waiting in the history is not taken during the wait', async () => {
    const world = await open();

    setName('Z');
    pressUndo();
    expect(probe.store!.getState().canRedo).toBe(true);
    const held = world.storage.hold('readText', isContractsPath);

    fireEvent.click(screen.getByTestId('pick-e1'));
    fireEvent.click(reverseButton());
    await held.reached;
    await enterContracts();
    await back();
    pressRedo();
    pressY();
    fireEvent.click(screen.getByTestId('btn-redo'));
    expect(nameOfSchemaA()).toBe('A');
    expect(probe.store!.getState().canRedo).toBe(true);
    await act(async () => held.release());
    await waitFor(() => expect(fromOfE1()).toBe('b'));
    expect(busy()).toEqual(FREE);
  });
});

const NEWER = JSON.stringify({ formatVersion: 999, schemaId: 'x', edges: {} });

describe('SessionView: a refusal after the round trip frees the button and gives the reason', () => {
  const cases = [
    [
      'corrupt',
      { contracts: '{ not json', fail: false, message: /Связь не развёрнута: файл контрактов/ },
    ],
    ['newer', { contracts: NEWER, fail: false, message: /более новой версией/ }],
    ['io', { contracts: undefined, fail: true, message: /Связь не развёрнута: файл контрактов/ }],
  ] as const;

  for (const where of ['schema', 'contracts'] as const) {
    it.each(cases)(
      `%s, the read ends in the ${where} view`,
      async (_, { contracts, fail, message }) => {
        const { storage, contractsPath, held } = await reverseWithReadParked({
          isStrict: false,
          contractsText: contracts,
        });
        const before = await storage.inner.readText(contractsPath);

        await enterContracts();

        if (where === 'schema') {
          await back();
        }

        expect(text()).not.toMatch(message);
        await act(async () => (fail ? held.fail() : held.release()));

        if (where === 'contracts') {
          await waitFor(() => expect(text()).toMatch(message));
          await back();
        }

        await waitFor(() => expect(busy()).toEqual(FREE));
        expect(text()).toMatch(message);
        expect(fromOfE1()).toBe('a');
        expect(await storage.inner.readText(contractsPath)).toBe(before);
        expect(probe.store!.getState().canRedo).toBe(false);
        pressUndo();
        expect(nameOfSchemaA()).toBe('A');
        expect(probe.store!.getState().canUndo).toBe(false);
        expect(errors.mock.calls).toEqual([]);
      },
    );
  }
});

describe('SessionView: the read gives no result or throws', () => {
  async function parked() {
    let done!: { resolve(value: unknown): void; reject(error: Error): void };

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
    async (isRoundTrip) => {
      const seen: unknown[] = [];
      const on = (error: unknown) => seen.push(error);

      process.on('unhandledRejection', on);

      try {
        const done = await parked();

        if (isRoundTrip) {
          fireEvent.click(screen.getByTestId('contracts-entry'));
          await waitFor(() => expect(sheetUp()).toBe(false));
          await back();
          expect(busy()).toEqual(BUSY);
        }

        await act(async () => done.reject(new Error('boom')));
        await free();
        await settle();
        // nothing but the exception itself
        expect(seen.filter((error) => (error as Error).message !== 'boom')).toEqual([]);
      } finally {
        process.off('unhandledRejection', on);
      }
    },
  );
});

async function expectBetaFreeOfTheWait() {
  // Beta has nothing of the wait
  await waitFor(() => expect(sheetUp()).toBe(true));
  fireEvent.click(screen.getByTestId('pick-e1'));
  expect(busy()).toEqual(FREE);
  setName('BZ');
  pressUndo();
  expect(nameOfSchemaA()).toBe('BA');
  expect(fromOfE1()).toBe('a');
  expect(text()).not.toMatch(/не применено|не развёрнута/);
  fireEvent.click(reverseButton());
  await waitFor(() => expect(fromOfE1()).toBe('b'));
  expect(errors.mock.calls).toEqual([]);
}

function expectContractsViewOnly() {
  expect(sheetUp()).toBe(false);
  expect(screen.queryByText('Beta')).toBeNull();
}

async function expectReversalWritten(storage: ParkedStorage, contractsPath: string) {
  const schema = JSON.parse(
    await storage.inner.readText(contractsPath.replace('.contracts.json', '.json')),
  );

  expect(schema.edges[0].from.node).toBe('b');
  const contracts = JSON.parse(await storage.inner.readText(contractsPath));

  expect(contracts.edges.e1[0].responsibility).toEqual({ to: 'A' });
  expect(reads(storage)).toBe(1);
}

type ParkedStorage = Awaited<ReturnType<typeof reverseWithReadParked>>['storage'];

describe('SessionView: the schema is switched or the screen is unmounted during the read', () => {
  // Beta waits for the reversal of Alpha, wherever the wait was begun and wherever Beta is chosen
  it.each([
    [false, 'both pressed before a redraw'],
    [true, 'in the schema view'],
    [false, 'after a round trip'],
  ])('strict=%s, %s: a switch waits for the reversal', async (isStrict, how) => {
    const { storage, contractsPath, held } =
      how === 'both pressed before a redraw'
        ? await pressedAtOnce()
        : await reverseWithReadParked({ isStrict });
    const schemaPath = contractsPath.replace('.contracts.json', '.json');
    const old = probe.store!;

    if (how !== 'both pressed before a redraw') {
      if (how !== 'in the schema view') {
        await enterContracts();
      }

      if (how === 'after a round trip') {
        await back();
      }

      fireEvent.click(screen.getByText('Beta'));
    }

    await settle();
    expect(probe.store).toBe(old);
    expect(nameOfSchemaA()).toBe('Z');
    expect(fromOfE1()).toBe('a');
    await act(async () => held.release());
    await waitFor(() => expect(nameOfSchemaA()).toBe('BA'));
    // both parts of Alpha are on the disk, each once
    const schema = JSON.parse(await storage.inner.readText(schemaPath));

    expect(schema.edges[0].from.node).toBe('b');
    expect(schema.nodes[0].name).toBe('Z');
    const contracts = JSON.parse(await storage.inner.readText(contractsPath));

    expect(contracts.edges.e1[0].responsibility).toEqual({ to: 'A' });
    expect(reads(storage)).toBe(1);
    await expectBetaFreeOfTheWait();
  });
  // the list of schemas is not drawn in the contracts view: the way out there is the one to the projects
  it.each([false, true])('strict=%s: from the contracts view to the projects', async (isStrict) => {
    const { storage, contractsPath, held, onBack } = await reverseWithReadParked({
      isStrict,
    });

    await enterContracts();
    expectContractsViewOnly();
    fireEvent.click(screen.getByRole('button', { name: /К проектам/ }));
    await settle();
    expect(onBack).not.toHaveBeenCalled();
    await act(async () => held.release());
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    await expectReversalWritten(storage, contractsPath);
    await settle();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(errors.mock.calls).toEqual([]);
  });
  // a reversal cannot be begun while a schema is being created
  it('while a schema is created the button is under inert, and it is back after a refusal', async () => {
    const { storage } = await open();

    fireEvent.click(screen.getByTestId('pick-e1'));
    expect(reverseButton().closest('[inert]')).toBeNull();
    const write = storage.hold('writeText', (path) => /schemas\/[^/]*\.json$/.test(path));

    fireEvent.click(screen.getByTestId('create-schema'));
    const field = screen.getByTestId('schema-name-editor').querySelector('input')!;

    fireEvent.change(field, { target: { value: 'Delta' } });
    // no wait between: the panel is shut by the very event that starts the creation
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(reverseButton().closest('[inert]')).not.toBeNull();
    await act(async () => write.reached);
    expect(reverseButton().closest('[inert]')).not.toBeNull();
    await act(async () => write.fail());
    await waitFor(() => expect(reverseButton().closest('[inert]')).toBeNull());
    expect(nameOfSchemaA()).toBe('A');
  });
  it.each(['schema', 'contracts'])('unmount in the %s view', async (where) => {
    const { held, unmount } = await reverseWithReadParked();
    const wait = loader.last!;

    if (where === 'contracts') {
      await enterContracts();
    }

    unmount();
    held.release();
    await waitOver(wait);
    await settle();
    expect(errors.mock.calls).toEqual([]);
  });
});

// only the sheet shows the bar of a missing chunk, and it is not mounted in the contracts view
describe('SessionView: the way out is stopped by a reversal without a result', () => {
  const BAR = /Изменение не применено/;

  async function parkedWithoutResult(where: 'schema' | 'contracts') {
    let resolve!: (value: unknown) => void;

    loader.override = () =>
      new Promise((done) => {
        resolve = done;
      });
    const world = await open();

    fireEvent.click(screen.getByTestId('pick-e1'));
    fireEvent.click(reverseButton());

    if (where === 'contracts') {
      fireEvent.click(screen.getByTestId('contracts-entry'));
      await waitFor(() => expect(sheetUp()).toBe(false));
    }

    return { ...world, end: () => act(async () => resolve(null)) };
  }

  const toProjects = () => fireEvent.click(screen.getByRole('button', { name: /К проектам/ }));

  it('from the contracts view: the project stays open, the bar is there; the next press leaves', async () => {
    const { end, onBack } = await parkedWithoutResult('contracts');

    toProjects();
    expect(text()).not.toMatch(BAR);
    await end();
    await waitFor(() => expect(text()).toMatch(BAR));
    await settle();
    expect(onBack).not.toHaveBeenCalled();
    toProjects();
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
  });
  it('a name of a new schema entered: not created, the field keeps the name, the bar is there', async () => {
    const { end, storage, contractsPath } = await parkedWithoutResult('schema');

    fireEvent.click(screen.getByTestId('create-schema'));
    const input = () => screen.getByTestId('schema-name-editor').querySelector('input')!;

    fireEvent.change(input(), { target: { value: 'Delta' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    await settle();
    await end();
    await waitFor(() => expect(text()).toMatch(BAR));
    await settle();
    expect(input().value).toBe('Delta');
    expect(input().disabled).toBe(false);
    const manifest = JSON.parse(
      await storage.inner.readText(contractsPath.replace(/schemas\/.*$/, 'project.json')),
    );

    expect(manifest.schemas.map((schema: { name: string }) => schema.name)).toEqual([
      'Alpha',
      'Beta',
    ]);
    expect(nameOfSchemaA()).toBe('A');
  });
  it('from the contracts view, no way out chosen: no bar, as before', async () => {
    const { end } = await parkedWithoutResult('contracts');

    await end();
    await settle();
    expect(text()).not.toMatch(BAR);
    expect(nameOfSchemaA()).toBe('A');
  });
});

describe('SessionView: with nothing to wait for, undo and redo work in the contracts view', () => {
  it('delete, Undo of the announcement, keys, buttons', async () => {
    await open();
    const notice = () => {
      const phase = probe.store!.getState().contracts;

      return phase.kind === 'ready' ? (phase.doc.edges['e1'] ?? []).length : null;
    };

    fireEvent.click(screen.getByTestId('pick-e1'));
    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() => expect(sheetUp()).toBe(false));
    const del = () => screen.findByRole('button', { name: 'Удалить контракт' });

    fireEvent.click(await del());
    expect(notice()).toBe(0);
    const undoButtons = await screen.findAllByRole('button', { name: 'Отменить' });
    const inStatus = undoButtons.filter(
      (undoButton) => undoButton.getAttribute('data-testid') !== 'btn-undo',
    );

    expect(inStatus).toHaveLength(1);
    fireEvent.click(inStatus[0]!);
    expect(notice()).toBe(1);
    pressRedo();
    expect(notice()).toBe(0);
    pressUndo();
    expect(notice()).toBe(1);
    pressY();
    expect(notice()).toBe(0);
    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(notice()).toBe(1);
    fireEvent.click(screen.getByTestId('btn-redo'));
    expect(notice()).toBe(0);
  });
});
