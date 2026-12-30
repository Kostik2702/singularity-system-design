// SSD-770: while a reversal waits for the contracts, the undo and redo buttons that have a step are dimmed and
// aria-disabled (never disabled), and show the history again after any outcome. SSD-841: a button without a step is
// aria-disabled too, so "no step" and "held" differ only in the history of the store. Scenarios S-2 (bytes), S-3, S-4, S-5,
// S-7…S-11 of the ticket; the browser part is tests/e2e/editor/reverse-edge-held.spec.ts.
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

const probe: { store: EditorStore | null; hold: ((next: boolean) => void) | null } = {
  store: null,
  hold: null,
};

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

// S-3, S-7: the real gate of the session; the test only gets its switch, so a wait starts with no press and no change of the store.
vi.mock('@/features/editor/screen/use-session-commands', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/features/editor/screen/use-session-commands')>();

  return {
    ...original,
    useReversalGate: () => {
      const gate = original.useReversalGate();

      probe.hold = gate.hold;

      return gate;
    },
  };
});

beforeAll(() => initI18n('ru'));
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  probe.store = null;
  probe.hold = null;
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

async function open(contractsText?: string) {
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
  const p1 = unwrap(
    await saveSchema({ adapter: storage, project: first.project }, schema, { now }),
  );
  const second = unwrap(await createSchema({ adapter: storage, project: p1 }, 'Beta', { now }));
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
  const app = (
    <AppContextProvider value={fakeAppContext({ storage })}>
      <EditorScreen dir={project.dir} onBack={vi.fn()} />
    </AppContextProvider>
  );

  render(app);
  await screen.findByTestId('title-block');
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );
  const schemaPath = storage.join(project.dir, project.manifest.schemas[0]!.file);

  return { storage, contractsPath, schemaPath };
}

function isContractsPath(path: string) {
  return path.endsWith('.contracts.json');
}

function button(id: 'btn-undo' | 'btn-redo') {
  return screen.getByTestId(id) as HTMLButtonElement;
}

function undo() {
  return button('btn-undo');
}

function redo() {
  return button('btn-redo');
}

/** Dimmed: the attribute, and the classes of Button that answer to it (their computed look is in the e2e specs). */
function dimmed(element: HTMLButtonElement) {
  return (
    element.getAttribute('aria-disabled') === 'true' &&
    ['aria-disabled:cursor-not-allowed', 'aria-disabled:opacity-50'].every((className) =>
      element.classList.contains(className),
    )
  );
}

/**
 * What the button is for the user: on, held (a step that has to wait), off (no step) or hint (FR-84). The markup of
 * held and off is one and the same (SSD-841), so the step is asked of the store. `disabled` is broken: it drops the focus.
 */
function stateOf(element: HTMLButtonElement): 'held' | 'off' | 'hint' | 'on' | 'broken' {
  const said = element.getAttribute('aria-description');
  const { canUndo, canRedo } = probe.store!.getState();
  const step = element.dataset['testid'] === 'btn-undo' ? canUndo : canRedo;

  if (element.hasAttribute('disabled')) {
    return 'broken';
  }

  if (!element.hasAttribute('aria-disabled')) {
    return said === null && step ? 'on' : 'broken';
  }

  if (!dimmed(element)) {
    return 'broken';
  }

  if (said !== null) {
    return 'hint';
  }

  return step ? 'held' : 'off';
}

function states() {
  return [stateOf(undo()), stateOf(redo())];
}

const HINT = 'Следующий шаг отмены — на схеме. Вернитесь к схеме, чтобы отменить его';

function sheetUp() {
  return document.querySelector('.react-flow') !== null;
}

function state() {
  return probe.store!.getState();
}

function nameOfSchemaA() {
  return state().schema.nodes.find((node) => node.id === 'a')!.name;
}

function names() {
  return state()
    .schema.nodes.slice(0, 2)
    .map((node) => node.name);
}

function fromOfE1() {
  return state().schema.edges.find((edge) => edge.id === 'e1')!.from.node;
}

function setName(name: string) {
  act(() => {
    state().dispatch({ type: 'updateNode', id: 'a', patch: { name } });
  });
}

function removeC1() {
  act(() => {
    state().dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'c1' });
  });
}

function pressUndo() {
  return fireEvent.keyDown(document, { key: 'z', code: 'KeyZ', ctrlKey: true });
}

function pressRedo() {
  return fireEvent.keyDown(document, { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true });
}

function settle() {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

/** The wait of that reversal is over: what must not happen after it is looked at only then. */
async function waitOver(wait: Promise<unknown>) {
  let over = false;
  const done = () => {
    over = true;
  };

  void wait.then(done, done);
  await waitFor(() => expect(over, 'the wait of the reversal is over').toBe(true));
}

/** Two renames (of two nodes: renames of one node in a row are one step), then one undo: a step each way. */
function stepEachWay() {
  setName('Y');
  act(() => {
    state().dispatch({ type: 'updateNode', id: 'b', patch: { name: 'W' } });
  });
  pressUndo();
  expect(names()).toEqual(['Y', 'B']);
  expect(states()).toEqual(['on', 'on']);
}

function pressReverse() {
  fireEvent.click(screen.getByTestId('pick-e1'));
  fireEvent.click(screen.getByTestId('inspector-reverse'));
}

async function reverseParked(world: Awaited<ReturnType<typeof open>>) {
  const held = world.storage.hold('readText', isContractsPath);

  pressReverse();
  await held.reached;

  return held;
}

async function enterContracts() {
  fireEvent.click(screen.getByTestId('contracts-entry'));
  await waitFor(() =>
    expect(screen.queryByRole('heading', { level: 1, name: /^Контракты:/ })).not.toBeNull(),
  );
  await waitFor(() => expect(sheetUp()).toBe(false));
}

function back() {
  return waitFor(() => {
    if (!sheetUp()) {
      fireEvent.keyDown(document, { key: 'Escape' });
    }

    expect(sheetUp()).toBe(true);
  });
}

/** Every state the button is seen in from now on, and every change of its `aria-disabled` and `disabled`. */
function startRecording(element: HTMLButtonElement) {
  const seen: string[] = [];
  const changed: string[] = [];
  const take = (list: MutationRecord[]) => {
    changed.push(...list.map((record) => record.attributeName!));

    if (list.length > 0) {
      seen.push(stateOf(element));
    }
  };

  const observer = new MutationObserver(take);

  observer.observe(element, {
    attributes: true,
    attributeFilter: ['aria-disabled', 'disabled', 'class'],
  });

  return {
    seen,
    changed,
    stop() {
      take(observer.takeRecords());
      observer.disconnect();
      expect(element.isConnected).toBe(true); // the same button all along, or the record means nothing
    },
  };
}

describe('S-2: a press of a held button does nothing', () => {
  it.each([
    ['btn-undo', 'mouse'],
    ['btn-undo', '{Enter}'],
    ['btn-undo', ' '],
    ['btn-redo', 'mouse'],
    ['btn-redo', '{Enter}'],
    ['btn-redo', ' '],
  ] as const)('%s, %s: the schema, the history, the bytes of S and C', async (id, way) => {
    const world = await open();
    const user = userEvent.setup();
    const press = async () => {
      if (way === 'mouse') {
        await user.click(button(id));
      } else {
        act(() => button(id).focus());
        await user.keyboard(way);
      }
    };

    stepEachWay();
    const bytes = async () => [
      await world.storage.inner.readText(world.schemaPath),
      await world.storage.inner.readText(world.contractsPath),
    ];
    const held = await reverseParked(world);

    // the autosave of the steps (1 s after the last one) lands before the bytes are taken, not during the press
    await waitFor(async () =>
      expect(await world.storage.inner.readText(world.schemaPath)).toContain('"name": "Y"'),
    );
    const before = await bytes();
    const { schema } = state();

    expect(states()).toEqual(['held', 'held']);
    await press();
    expect(state().schema).toBe(schema);
    expect([state().canUndo, state().canRedo]).toEqual([true, true]);
    expect(await bytes()).toEqual(before);
    expect(screen.getByTestId('frame-status').textContent).toBe('');
    expect(screen.queryAllByRole('alert')).toEqual([]);
    // control: the same press after the wait (the read fails, so both steps are still there) makes the step
    await act(async () => held.fail());
    await waitFor(() => expect(states()).toEqual(['on', 'on']));
    await press();
    expect(names()).toEqual(id === 'btn-undo' ? ['A', 'B'] : ['Y', 'W']);
  });
});

describe('S-3, S-4, S-9: the contracts view', () => {
  it('S-3: a wait that starts by itself dims the button with a step of the selection', async () => {
    await open();
    fireEvent.click(screen.getByTestId('pick-e1'));
    await enterContracts();
    await waitFor(() => expect(state().contracts.kind).toBe('ready'));
    removeC1();
    expect(states()).toEqual(['on', 'off']);
    act(() => probe.hold!(true));
    expect(states()).toEqual(['held', 'off']);
    const doc = state().contracts;

    fireEvent.click(undo());
    pressUndo();
    expect(state().contracts).toBe(doc);
    act(() => probe.hold!(false));
    expect(states()).toEqual(['on', 'off']);
    fireEvent.click(undo());
    expect(state().contracts).not.toBe(doc);
    // the same for a redo step
    expect(states()).toEqual(['off', 'on']);
    act(() => probe.hold!(true));
    expect(states()).toEqual(['off', 'held']);
    const undone = state().contracts;

    fireEvent.click(redo());
    pressRedo();
    expect(state().contracts).toBe(undone);
    act(() => probe.hold!(false));
    pressRedo();
    expect(states()).toEqual(['on', 'off']);
  });

  it('S-4: the hint about a step on the schema is stronger than the wait', async () => {
    const world = await open();

    setName('Z');
    const held = await reverseParked(world);

    expect(states()).toEqual(['held', 'off']);
    await enterContracts();
    expect(states()).toEqual(['hint', 'off']);
    expect(undo().getAttribute('aria-description')).toBe(HINT);
    await act(async () => userEvent.setup({ delay: null }).hover(undo()));
    expect((await screen.findByRole('tooltip')).textContent).toBe(HINT);
    await act(async () => held.release());
  });

  it('S-9: the wait ends in the contracts view', async () => {
    const world = await open();
    const held = await reverseParked(world);

    await enterContracts();
    expect(states()).toEqual(['off', 'off']);
    await act(async () => held.release());
    await waitFor(() => expect(fromOfE1()).toBe('b'));
    expect(states()).toEqual(['hint', 'off']);
    expect(undo().getAttribute('aria-description')).toBe(HINT);
    await back();
    expect(states()).toEqual(['on', 'off']);
  });
});

describe('S-5, S-7: the start of the wait', () => {
  it('S-5: the first step appears during the wait: off -> held, never on', async () => {
    const world = await open();
    const held = await reverseParked(world);

    expect(states()).toEqual(['off', 'off']);
    const log = startRecording(undo());

    setName('Z');
    expect(states()).toEqual(['held', 'off']);
    setName('ZZ');
    log.stop();
    expect(log.changed).toEqual([]); // not one change of the attributes, so it was not on in between either
    await act(async () => held.release());
    await waitFor(() => expect(states()).toEqual(['on', 'off']));
  });

  it.each(['btn-undo', 'btn-redo'] as const)(
    'S-7: %s keeps the focus when the wait starts and ends',
    async (id) => {
      await open();
      stepEachWay();
      const element = button(id);

      act(() => element.focus());
      const log = startRecording(element);

      act(() => probe.hold!(true));
      expect(document.activeElement).toBe(element);
      expect(stateOf(element)).toBe('held');
      act(() => probe.hold!(false));
      log.stop();
      expect(document.activeElement).toBe(element);
      expect(button(id)).toBe(element);
      expect(log.changed).toContain('aria-disabled');
      expect(log.changed).not.toContain('disabled');
    },
  );
});

describe('S-8: any outcome gives the buttons back to the history', () => {
  type Outcome = 'done' | 'corrupt' | 'io' | 'no chunk' | 'exception';
  const cases: [Outcome, 'on' | 'off', RegExp | null][] = [
    ['done', 'off', null],
    ['corrupt', 'on', /Связь не развёрнута: файл контрактов/],
    ['io', 'on', /Связь не развёрнута: файл контрактов/],
    ['no chunk', 'on', /Изменение не применено/],
    ['exception', 'on', null],
  ];

  it.each(cases)('%s: undo is on, redo is %s', async (outcome, redoAfter, message) => {
    const thrown: unknown[] = [];
    const onThrown = (error: unknown) => thrown.push(error);

    process.on('unhandledRejection', onThrown);

    try {
      const world = await open(outcome === 'corrupt' ? '{ not json' : undefined);

      stepEachWay();
      let finish: () => void;

      if (outcome === 'no chunk' || outcome === 'exception') {
        loader.override = () =>
          new Promise((resolve, reject) => {
            finish = () => (outcome === 'exception' ? reject(new Error('boom')) : resolve(null));
          });
        pressReverse();
      } else {
        const held = await reverseParked(world);

        finish = () => (outcome === 'io' ? held.fail() : held.release());
      }

      expect(states()).toEqual(['held', 'held']);
      await act(async () => finish());
      await waitFor(() => expect(states()).toEqual(['on', redoAfter]));
      expect(fromOfE1()).toBe(outcome === 'done' ? 'b' : 'a');
      const text = document.body.textContent ?? '';

      if (message !== null) {
        expect(text).toMatch(message);
      } else {
        expect(text).not.toMatch(/не развёрнута|не применено/);
      }

      // the button is not only drawn as available
      fireEvent.click(undo());
      expect([nameOfSchemaA(), fromOfE1()]).toEqual(outcome === 'done' ? ['Y', 'a'] : ['A', 'a']);
      const due = outcome === 'exception' ? ['boom'] : [];

      // the exception that is due is an event; that there is nothing else is looked at after the pause
      await waitFor(() => expect(thrown).toHaveLength(due.length));
      await settle();
      expect(thrown.map((error) => (error as Error).message)).toEqual(due);
    } finally {
      process.off('unhandledRejection', onThrown);
    }
  });
});

describe('S-10: another schema does not inherit the wait', () => {
  // SSD-822: Beta opens only after the reversal of Alpha
  it('Beta opens after the read of Alpha, and its buttons are free from the start', async () => {
    const world = await open();

    setName('Z');
    const held = await reverseParked(world);
    const wait = loader.last!;

    expect(states()).toEqual(['held', 'off']);
    fireEvent.click(screen.getByText('Beta'));
    await settle();
    expect(nameOfSchemaA()).toBe('Z');
    expect(states()).toEqual(['held', 'off']);
    await act(async () => held.release());
    await waitOver(wait);
    await waitFor(() => expect(nameOfSchemaA()).toBe('BA'));
    expect(states()).toEqual(['off', 'off']);
    setName('BZ');
    expect(states()).toEqual(['on', 'off']);
    const log = startRecording(undo());

    await settle();
    log.stop();
    expect(log.changed).toEqual([]);
    expect(states()).toEqual(['on', 'off']);
  });
});

describe('S-11: nothing to wait for', () => {
  const NEWER = JSON.stringify({ formatVersion: 999, schemaId: 'x', edges: {} });

  it.each([
    ['in memory', undefined, 'ready'],
    ['a newer version, already known', NEWER, 'blocked'],
  ] as const)('%s: aria-disabled never appears', async (_, contractsText, phase) => {
    const world = await open(contractsText);

    fireEvent.click(screen.getByTestId('pick-e1'));
    await enterContracts();
    await waitFor(() => expect(state().contracts.kind).toBe(phase));

    if (phase === 'ready') {
      // a step of the contracts keeps the document in memory after the return
      removeC1();
      await back();
    } else {
      await back();
      setName('Z');
    }

    expect(state().contracts.kind).toBe(phase);
    expect(states()).toEqual(['on', 'off']);
    const reads = () =>
      world.storage.log.filter((call) => call.op === 'readText' && isContractsPath(call.path))
        .length;
    const before = reads();
    const log = startRecording(undo());

    pressReverse();
    await settle();
    log.stop();
    expect(fromOfE1()).toBe(phase === 'ready' ? 'b' : 'a');
    expect(reads()).toBe(before);
    expect(log.changed).toEqual([]);
  });

  it('control: the same record sees a real wait', async () => {
    const world = await open();

    setName('Z');
    const log = startRecording(undo());
    const held = await reverseParked(world);

    await act(async () => held.release());
    await waitFor(() => expect(fromOfE1()).toBe('b'));
    await waitFor(() => expect(undo().getAttribute('aria-disabled')).toBeNull());
    await settle();
    log.stop();
    expect(log.changed.filter((attribute) => attribute === 'aria-disabled')).toHaveLength(2);
    expect(log.seen).toEqual(['held', 'on']);
  });

  // Taken from the base e19b34f (SSD-773 compared the whole outerHTML once): all attributes but the shared ones
  // (type, data-*, the classes of IconButton). SSD-841 changed one thing: without a step it is `aria-disabled`, not
  // `disabled`, and dimmed by it.
  it('the attributes of both buttons in both views are those of the base e19b34f', async () => {
    const seen = () =>
      [undo(), redo()].map((element) => {
        const own = element
          .getAttributeNames()
          .filter((name) => name !== 'type' && name !== 'class' && !name.startsWith('data-'))
          .sort()
          .map((name) => `${name}=${element.getAttribute(name)}`);

        return [...own, ...(dimmed(element) ? ['dimmed'] : [])];
      });
    const UNDO = ['aria-keyshortcuts=Control+Z', 'aria-label=Отменить'];
    const REDO = ['aria-keyshortcuts=Control+Y Control+Shift+Z', 'aria-label=Повторить'];
    const hinted = (own: string[]) => [
      `aria-description=${HINT}`,
      'aria-disabled=true',
      ...own,
      'dimmed',
    ];
    const off = (own: string[]) => ['aria-disabled=true', ...own, 'dimmed'];

    await open();
    expect(seen()).toEqual([off(UNDO), off(REDO)]);
    stepEachWay();
    expect(seen()).toEqual([UNDO, REDO]);
    fireEvent.click(screen.getByTestId('pick-e1'));
    await enterContracts();
    await waitFor(() => expect(state().contracts.kind).toBe('ready'));
    expect(seen()).toEqual([hinted(UNDO), hinted(REDO)]);
    removeC1();
    expect(seen()).toEqual([UNDO, off(REDO)]);
    pressUndo();
    expect(seen()).toEqual([hinted(UNDO), REDO]);
  });
});
