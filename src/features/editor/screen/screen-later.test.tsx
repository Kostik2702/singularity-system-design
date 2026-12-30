import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Profiler, StrictMode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { nodeCornerAt } from '@/canvas';
import type { Project } from '@/common/types/storage/projects/project';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from './editor-screen';

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  return {
    ...original,
    Canvas: () => (
      <div data-testid="canvas">
        <div data-testid="sheet-node" tabIndex={0} />
      </div>
    ),
  };
});

// `jsdom` does no layout: the scroll of an element is the number it was given
const scrolled = new WeakMap<Element, number>();

Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
  configurable: true,
  get(this: Element) {
    return scrolled.get(this) ?? 0;
  },
  set(this: Element, top: number) {
    scrolled.set(this, top);
  },
});

beforeAll(() => initI18n('en'));
afterEach(cleanup);

async function open(onRender: () => void = () => {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  const next = await createSchema({ adapter: storage, project: created.value }, 'Alpha');

  if (!next.ok) {
    throw new Error('setup');
  }

  const project: Project = next.value.project;
  const onBack = vi.fn();

  render(
    <StrictMode>
      <AppContextProvider value={fakeAppContext({ storage })}>
        <Profiler id="screen" onRender={onRender}>
          <EditorScreen dir={project.dir} onBack={onBack} />
        </Profiler>
      </AppContextProvider>
    </StrictMode>,
  );
  await screen.findByTestId('title-block');

  return { storage, project, onBack, user: userEvent.setup() };
}

function paletteItem(type: string) {
  return screen
    .getAllByTestId('palette-item')
    .find((element) => element.getAttribute('data-node-type') === type) as HTMLElement;
}

function nodes() {
  return screen.getByTestId('node-count').textContent;
}

function activeRow() {
  return screen.getAllByTestId('schema-item').find((element) => element.dataset.active === 'true')
    ?.textContent;
}

/** The scrolling element of the left column that is on the screen now. */
function leftColumn() {
  return screen.getByTestId('create-schema').closest<HTMLElement>('.overflow-y-auto')!;
}

function scrollTo(element: HTMLElement, top: number) {
  element.scrollTop = top;
  fireEvent.scroll(element);
}

async function renameActive({ user }: Awaited<ReturnType<typeof open>>, name: string) {
  const row = screen
    .getAllByTestId('schema-item')
    .find((element) => element.dataset.active === 'true')!;

  await user.click(within(row).getByRole('button', { name: 'Rename' }));
  await user.clear(screen.getByRole('textbox'));
  await user.type(screen.getByRole('textbox'), `${name}{Enter}`);
  await waitFor(() => expect(activeRow()).toContain(name));
}

/** "+", Enter, with the write of `project.json` held: the creation is under way. */
async function creating({ storage, user }: Awaited<ReturnType<typeof open>>) {
  const write = storage.hold('writeText', (path) => path.endsWith('/project.json'));

  await user.click(screen.getByTestId('create-schema'));
  await user.keyboard('{Enter}');
  await act(() => write.reached);

  return write;
}

describe('the palette while a schema is created (SSD-878)', () => {
  it('two clicks add two nodes to the new schema, one step of history each', async () => {
    const world = await open();
    const write = await creating(world);

    fireEvent.click(paletteItem('queue'));
    fireEvent.click(paletteItem('service'));
    expect(nodes()).toContain('0');

    await act(async () => write.release());

    await waitFor(() => expect(nodes()).toContain('2'));
    expect(activeRow()).toContain('Diagram 2');
    await world.user.keyboard('{Control>}z{/Control}');
    expect(nodes()).toContain('1');
  });

  it('chosen with the keyboard, the focus is on the same item of the new schema', async () => {
    const world = await open();
    const write = await creating(world);

    paletteItem('queue').focus();
    await world.user.keyboard('{Enter}');

    await act(async () => write.release());

    await waitFor(() => expect(nodes()).toContain('1'));
    expect(document.activeElement).toBe(paletteItem('queue'));
  });

  it('a failed creation adds it nowhere', async () => {
    const world = await open();

    world.storage.failOn('writeText', {
      match: (path) => path.includes('/schemas/'),
      times: 1,
      error: new Error('full'),
    });
    const write = world.storage.hold('readText', (path) => path.endsWith('/project.json'));

    await world.user.click(screen.getByTestId('create-schema'));
    await world.user.keyboard('{Enter}');
    await act(() => write.reached);
    fireEvent.click(paletteItem('queue'));
    await act(async () => write.release());
    await screen.findByRole('textbox');

    expect(nodes()).toContain('0');
    await world.user.click(screen.getByRole('textbox'));
    await world.user.keyboard('{Enter}');
    await waitFor(() => expect(activeRow()).toContain('Diagram 2'));
    expect(nodes()).toContain('0');
  });

  it('a type dropped over the sheet goes to the new schema', async () => {
    const world = await open();
    const write = await creating(world);
    const data = { types: ['application/x-ssd-node-type'], getData: () => 'queue' };
    // `jsdom` has no `DragEvent`: a mouse event of that type carries the point
    const drop = new MouseEvent('drop', { bubbles: true, clientX: 100, clientY: 100 });

    Object.defineProperty(drop, 'dataTransfer', { value: data });
    fireEvent(screen.getByTestId('canvas'), drop);

    await act(async () => write.release());

    await waitFor(() => expect(nodes()).toContain('1'));
  });

  it('the way out chosen meanwhile goes after the node is in the new schema, which is written', async () => {
    const world = await open();
    const write = await creating(world);

    fireEvent.click(paletteItem('queue'));
    await world.user.click(screen.getByTestId('btn-back'));
    expect(world.onBack).not.toHaveBeenCalled();

    await act(async () => write.release());

    await waitFor(() => expect(world.onBack).toHaveBeenCalledTimes(1));
    const file = world.storage.join(world.project.dir, 'schemas/diagram-2.json');

    await waitFor(async () =>
      expect(JSON.parse(await world.storage.readText(file)).nodes).toHaveLength(1),
    );
  });

  // A fast disk can open the new schema before any type is chosen
  it('the focus the keyboard left on a palette item stays on it in the new schema', async () => {
    const world = await open();
    const write = world.storage.hold('writeText', (path) => path.endsWith('/project.json'));

    await world.user.click(screen.getByTestId('create-schema'));
    await world.user.tab();
    await act(() => write.reached);
    const type = (document.activeElement as HTMLElement).dataset.nodeType!;

    expect(type).toBeTruthy();

    await act(async () => write.release());

    await waitFor(() => expect(activeRow()).toContain('Diagram 2'));
    expect(document.activeElement).toBe(paletteItem(type));
    expect(nodes()).toContain('0');
  });

  // In a browser microtasks run between the blur of the field and the focus of the item: a fast disk opens the
  // new schema while the focus is still on its way
  it('the item the focus is on its way to gets it in the new schema', async () => {
    const world = await open();
    const write = world.storage.hold('writeText', (path) => path.endsWith('/project.json'));

    await world.user.click(screen.getByTestId('create-schema'));
    const field = screen.getByRole<HTMLInputElement>('textbox');

    // The focus has left the field already, so the field cannot blur itself once more
    vi.spyOn(field, 'blur').mockImplementation(() => {});
    fireEvent.keyDown(field, { key: 'Tab' });
    fireEvent.focusOut(field, { relatedTarget: paletteItem('queue') });
    await act(() => write.reached);

    await act(async () => write.release());

    await waitFor(() => expect(activeRow()).toContain('Diagram 2'));
    expect(document.activeElement).toBe(paletteItem('queue'));
  });

  // Where the node lands is not the middle of the sheet: its centre is where the type was let go
  it('a type dropped over the sheet lands where it was let go', async () => {
    const world = await open();
    const write = await creating(world);
    const data = { types: ['application/x-ssd-node-type'], getData: () => 'queue' };
    const drop = new MouseEvent('drop', { bubbles: true, clientX: 600, clientY: 400 });

    Object.defineProperty(drop, 'dataTransfer', { value: data });
    fireEvent(screen.getByTestId('canvas'), drop);

    await act(async () => write.release());
    await waitFor(() => expect(nodes()).toContain('1'));
    await world.user.keyboard('{Control>}s{/Control}');

    const file = world.storage.join(world.project.dir, 'schemas/diagram-2.json');

    await waitFor(async () => {
      const written = JSON.parse(await world.storage.readText(file));

      expect(written.layout.nodes[written.nodes[0]?.id]).toMatchObject(
        nodeCornerAt({ x: 600, y: 400 }, 'queue'),
      );
    });
  });

  it('a node of the sheet that is closed at the release loses the focus', async () => {
    const world = await open();
    const write = world.storage.hold('writeText', (path) => path.endsWith('/project.json'));

    await world.user.click(screen.getByTestId('create-schema'));
    const node = screen.getByTestId('sheet-node');

    // The press on the node takes the focus off the name field, and that creates the schema
    await world.user.pointer({ keys: '[MouseLeft>]', target: node });
    await act(() => write.reached);
    expect(document.activeElement).toBe(node);

    await world.user.pointer({ keys: '[/MouseLeft]', target: node });

    await waitFor(() => expect(document.activeElement).not.toBe(node));
    await act(async () => write.release());
  });

  it('the name field scrolling its own text does not forget the scroll of the column', async () => {
    const world = await open();
    const write = world.storage.hold('writeText', (path) => path.endsWith('/project.json'));

    scrollTo(leftColumn(), 300);
    await world.user.click(screen.getByTestId('create-schema'));
    fireEvent.scroll(screen.getByRole('textbox'));
    await world.user.keyboard('{Enter}');
    await act(() => write.reached);

    await act(async () => write.release());

    await waitFor(() => expect(activeRow()).toContain('Diagram 2'));
    expect(leftColumn().scrollTop).toBe(300);
  });

  it.each(['renaming', 'creation'])(
    'a schema chosen from the scrolled list, then a %s: the column keeps its scroll (SSD-924)',
    async (what) => {
      const world = await open();

      await world.user.click(screen.getByTestId('create-schema'));
      await world.user.keyboard('{Enter}');
      await waitFor(() => expect(activeRow()).toContain('Diagram 2'));
      scrollTo(leftColumn(), 300);
      await world.user.click(screen.getByRole('button', { name: /Alpha$/ }));
      await waitFor(() => expect(activeRow()).toContain('Alpha'));
      // The column stands above the schema and is not built anew with it
      expect(leftColumn().scrollTop).toBe(300);

      if (what === 'renaming') {
        await renameActive(world, 'Bills');
      } else {
        await world.user.click(screen.getByTestId('create-schema'));
        await world.user.keyboard('{Enter}');
        await waitFor(() => expect(activeRow()).toContain('Diagram 3'));
      }

      expect(leftColumn().scrollTop).toBe(300);
    },
  );

  it.each([
    [
      // The item under the hand is the same one after the creation
      'clicked with the mouse keeps the focus',
      async (world: Awaited<ReturnType<typeof open>>) => {
        await world.user.click(paletteItem('queue'));
      },
      'queue',
    ],
    [
      'left by the keyboard is not given it back',
      async (world: Awaited<ReturnType<typeof open>>) => {
        paletteItem('queue').focus();
        await world.user.keyboard('{Enter}');
        await world.user.tab({ shift: true });
        act(() => screen.getByTestId('btn-back').focus());
      },
      undefined,
    ],
  ])('a palette item %s', async (_name, press, focused) => {
    const world = await open();
    const write = await creating(world);

    await press(world);

    await act(async () => write.release());

    await waitFor(() => expect(nodes()).toContain('1'));
    expect((document.activeElement as HTMLElement).dataset.nodeType).toBe(focused);
  });
});

function queueData() {
  return {
    types: ['application/x-ssd-node-type'],
    getData: () => 'queue',
    dropEffect: 'none',
  };
}

/** A drag event of the type over `target`; `taken`: it was cancelled, which is how a drop is accepted. */
function drag(type: 'dragover' | 'drop', target: HTMLElement, data = queueData()) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: 100,
    clientY: 100,
  });

  Object.defineProperty(event, 'dataTransfer', { value: data });

  return { taken: !fireEvent(target, event), effect: data.dropEffect };
}

/** The counter says exactly `count`: "20" must not pass for "0". */
function nodesAre(count: string) {
  expect(nodes()?.match(/\d+/)?.[0]).toBe(count);
}

/** Leaves the work `what` of the program held at its write; "does nothing" holds none. */
async function startWork(world: Awaited<ReturnType<typeof open>>, what: string) {
  if (what === 'deletes another one') {
    await world.user.click(screen.getByTestId('create-schema'));
    await world.user.keyboard('{Enter}');
    await waitFor(() => expect(activeRow()).toContain('Diagram 2'));
  }

  const { storage, user } = world;
  let write: ReturnType<typeof storage.hold> | null = null;

  if (what === 'deletes another one') {
    write = storage.hold('writeText', (path) => path.endsWith('/project.json'));
  }

  if (what === 'creates a schema') {
    write = await creating(world);
  }

  if (what === 'deletes another one') {
    const row = screen
      .getByRole('button', { name: /Alpha$/ })
      .closest<HTMLElement>('[data-testid="schema-item"]')!;

    await user.click(within(row).getByRole('button', { name: 'Delete diagram' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await act(() => write!.reached);
  }

  if (what === 'renames by a key') {
    write = storage.hold('writeText', (path) => path.endsWith('/project.json'));
    const row = screen.getAllByTestId('schema-item')[0]!;

    await user.click(within(row).getByRole('button', { name: 'Rename' }));
    await user.clear(screen.getByRole('textbox'));
    await user.type(screen.getByRole('textbox'), 'Bills{Enter}');
    await act(() => write!.reached);
  }

  return write;
}

describe('what the sheet promises to a type of the palette (SSD-947)', () => {
  it.each(['creates a schema', 'deletes another one', 'renames by a key', 'does nothing'])(
    'the program %s: "copy" only if the drop will be taken',
    async (what) => {
      const world = await open();
      const write = await startWork(world, what);
      const shouldTake = what === 'creates a schema';

      expect(drag('dragover', screen.getByTestId('canvas'))).toEqual(
        shouldTake ? { taken: true, effect: 'copy' } : { taken: false, effect: 'none' },
      );
      drag('drop', screen.getByTestId('canvas'));
      await act(async () => write?.release());
      // The operation has done its work
      const rows = () => screen.getAllByTestId('schema-item').map((element) => element.textContent);

      if (what === 'creates a schema') {
        await waitFor(() => expect(activeRow()).toContain('Diagram 2'));
      }

      if (what === 'deletes another one') {
        await waitFor(() => expect(rows()).toHaveLength(1));
      }

      if (what === 'renames by a key') {
        await waitFor(() => expect(activeRow()).toContain('Bills'));
      }

      await waitFor(() => nodesAre(shouldTake ? '1' : '0'));
    },
  );

  it.each([
    ['let go over the sheet', 'canvas', '1'],
    ['taken away to the left column', 'create-schema', '0'],
  ])(
    'the question of the cursor keeps nothing and draws nothing: the type %s',
    async (_name, where, count) => {
      const onRender = vi.fn();
      const world = await open(onRender);
      const write = await creating(world);

      onRender.mockClear();

      for (let i = 0; i < 20; i += 1) {
        drag('dragover', screen.getByTestId('canvas'));
      }

      expect(onRender).not.toHaveBeenCalled();
      drag('drop', screen.getByTestId(where));
      await act(async () => write.release());
      await waitFor(() => expect(activeRow()).toContain('Diagram 2'));
      await waitFor(() => nodesAre(count));
    },
  );
});
