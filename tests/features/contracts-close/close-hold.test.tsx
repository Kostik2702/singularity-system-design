// The close question of the Tauri window must not lose the unfinished name of a message shared by several connections.
// Everything from the platform to the editor screen is real.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditor } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { loadPlatform } from '@/app/platform';
import type { TestCloseEvent } from '@/features/app-context/test-support';
import { CloseHarness, createNamedMessage } from './support';

// The whole close path is real; only the Tauri window is replaced by the same order of calls: handler, then destroy.

const tauri = vi.hoisted(() => ({
  listener: null as null | ((event: TestCloseEvent) => Promise<void>),
  destroy: vi.fn<() => Promise<void>>(),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: (event: TestCloseEvent) => Promise<void>) => {
      tauri.listener = async (event) => {
        await handler(event);

        if (!event.isPreventDefault()) {
          await tauri.destroy();
        }
      };

      return () => {};
    },
    destroy: () => tauri.destroy(),
  }),
}));

vi.mock('@tauri-apps/api/path', () => ({
  appConfigDir: async () => '/config/app',
  documentDir: async () => '/docs',
}));

vi.mock('@/storage/adapters/tauri', async () => {
  const { MemoryStorage: Memory } = await import('@/storage/adapters/memory/memory-storage');

  return { createTauriStorage: () => new Memory() };
});

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  function Canvas() {
    const select = useEditor((state) => state.select);
    const dispatch = useEditor((state) => state.dispatch);

    return (
      <>
        <button data-testid="pick-e2" onClick={() => select({ nodes: [], edges: ['e2'] })}>
          e2
        </button>
        <button
          data-testid="dirty-schema"
          onClick={() => dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 5, y: 5 }] })}
        >
          dirty
        </button>
      </>
    );
  }

  return { ...original, Canvas };
});

beforeAll(() => {
  void initI18n('en');
  Object.assign(window, { __TAURI_INTERNALS__: {} });
});

afterAll(() => {
  delete (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'];
});

beforeEach(() => {
  tauri.listener = null;
  tauri.destroy.mockReset();
  tauri.destroy.mockResolvedValue(undefined);
});

// A close request left inside act() by a failing test would keep the act scope open and break every later test.
const pendingCloses: Promise<void>[] = [];

afterEach(async () => {
  const cancel = screen.queryByTestId('close-guard-cancel');

  if (cancel !== null) {
    fireEvent.click(cancel);
  }

  const pending = pendingCloses.splice(0);

  await Promise.race([Promise.allSettled(pending), new Promise((ok) => setTimeout(ok, 2000))]);
  cleanup();
  vi.restoreAllMocks();
});

const body = {
  title: 'Created',
  payload: [{ id: 'p1', name: 'orderId', type: 'string' }],
};

interface SetupOptions {
  autosave: boolean;
  peer: string;
}

/** The project "Chat" with the schema `A -e2-> Q -e3-> C` saved in the storage. */
async function saveQueueSchema(storage: ScriptedStorage) {
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const added = unwrap(await createSchema({ adapter: storage, project }, 'Alpha'));

  project = added.project;
  const schema = blankSchema({
    id: added.schema.id,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'service', name: 'A' },
      { id: 'q', type: 'queue', name: 'Q' },
      { id: 'c', type: 'service', name: 'C' },
    ],
    edges: [
      {
        id: 'e2',
        type: 'async',
        from: { node: 'a' },
        to: { node: 'q' },
        contractCount: 1,
      },
      {
        id: 'e3',
        type: 'async',
        from: { node: 'q' },
        to: { node: 'c' },
        contractCount: 1,
      },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, q: { x: 100, y: 0 }, c: { x: 200, y: 0 } },
      edges: { e2: { waypoints: [] }, e3: { waypoints: [] } },
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema));

  return { project, schemaId: added.schema.id };
}

type QueueSchema = Awaited<ReturnType<typeof saveQueueSchema>>;

/** The contracts file of the schema: a message on each connection; returns its path. */
async function writeMessages(
  storage: ScriptedStorage,
  { project, schemaId }: QueueSchema,
  peer: string,
) {
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );

  await storage.writeText(
    contractsPath,
    serializeContracts({
      formatVersion: 1,
      schemaId,
      edges: {
        e2: [createNamedMessage('m1', 'OrderCreated', body)],
        e3: [createNamedMessage('m2', peer, peer === 'OrderCreated' ? body : { title: 'x' })],
      },
    } as never),
  );

  return contractsPath;
}

/** The paths written from now on, in order. */
function recordWrites(storage: ScriptedStorage) {
  const writes: string[] = [];
  const write = storage.writeText.bind(storage);

  vi.spyOn(storage, 'writeText').mockImplementation(async (path: string, text: string) => {
    writes.push(path);

    return write(path, text);
  });

  return writes;
}

type User = ReturnType<typeof userEvent.setup>;

/** The names of the two messages in the contracts file. */
async function readMessageNames(storage: ScriptedStorage, contractsPath: string) {
  const file = JSON.parse(await storage.readText(contractsPath)) as {
    edges: Record<string, { name: string }[]>;
  };

  return [file.edges['e2']![0]!.name, file.edges['e3']![0]!.name];
}

/** Opens the message of the connection `e2` for editing. */
async function editMessage(user: User) {
  await user.click(await screen.findByTestId('pick-e2'));
  await user.click(await screen.findByTestId('contracts-entry'));
  const row = await screen.findByTestId('contract-row');

  await user.click(row.querySelector<HTMLElement>('[data-row-key]')!);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
}

async function typeX(user: User) {
  const name = screen.getByLabelText('Message name') as HTMLInputElement;

  await user.type(name, 'X');
  expect(name.value).toBe('OrderCreatedX');

  return name;
}

async function typeMore(user: User, more: string, expected: string) {
  const name = screen.getByLabelText('Message name') as HTMLInputElement;

  await user.type(name, more);
  expect(name.value).toBe(expected);
}

/** A second unsaved change (schema), so that the close asks; made on the sheet before the contracts view. */
async function dirtySchema(user: User) {
  await user.click(await screen.findByTestId('dirty-schema'));
}

/** `A -e2-> Q -e3-> C`. peer === 'OrderCreated' -> a group of two (same name and body). */
async function setup({ autosave, peer }: SetupOptions) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const saved = await saveQueueSchema(storage);
  const contractsPath = await writeMessages(storage, saved, peer);
  const writes = recordWrites(storage);
  const platform = await loadPlatform();

  expect(platform.kind).toBe('tauri');
  render(
    <CloseHarness
      platform={platform}
      storage={storage}
      dir={saved.project.dir}
      autosave={autosave}
    />,
  );
  await vi.waitFor(() => expect(tauri.listener).not.toBeNull());
  const user = userEvent.setup();

  return {
    user,
    namesOnDisk: () => readMessageNames(storage, contractsPath),
    enter: () => editMessage(user),
    typeX: () => typeX(user),
    typeMore: (more: string, expected: string) => typeMore(user, more, expected),
    cWrites: () => writes.filter((path) => path === contractsPath).length,
    storage,
    cPath: contractsPath,
    writes,
    dirtySchema: () => dirtySchema(user),
  };
}

function requestClose() {
  let isPrevented = false;
  const event: TestCloseEvent = {
    preventDefault: () => {
      isPrevented = true;
    },
    isPreventDefault: () => isPrevented,
  };
  const settled = act(async () => {
    await tauri.listener!(event);
  });

  pendingCloses.push(settled);

  return { settled, prevented: () => isPrevented };
}

const RENAME_QUESTION = /Rename the message on 2 connections/;

function nameField() {
  return screen.getByLabelText('Message name') as HTMLInputElement;
}

/** Group of two, autosave off, a schema change unsaved, 'X' typed into the Name; the field keeps the focus. */
async function typedWithQuestion() {
  const rig = await setup({ autosave: false, peer: 'OrderCreated' });

  await rig.dirtySchema();
  await rig.enter();
  const field = await rig.typeX();

  expect(document.activeElement).toBe(field);
  expect(screen.queryByText(RENAME_QUESTION)).toBeNull();

  return rig;
}

function expectWindowKept(close: ReturnType<typeof requestClose>) {
  expect(close.prevented()).toBe(true);
  expect(tauri.destroy).not.toHaveBeenCalled();
  expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
}

describe('group > 1, the close question is asked', () => {
  it('"Cancel" (mouse): window open, text and focus in the field, disk unchanged; Tab then asks "Rename?"', async () => {
    const rig = await typedWithQuestion();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    // The guard question took the focus away from the field
    expect(document.activeElement).not.toBe(nameField());
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await close.settled;
    expectWindowKept(close);
    expect(nameField().value).toBe('OrderCreatedX');
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    expect(screen.queryByText(RENAME_QUESTION)).toBeNull();
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
    expect(rig.writes).toEqual([]);
    // The hold is let go: leaving the field asks as before
    await rig.user.tab();
    expect(await screen.findByText(RENAME_QUESTION)).toBeTruthy();
    expect(nameField().value).toBe('OrderCreatedX');
  });

  it('"Cancel" by Escape (keyboard): the typed text stays in the field', async () => {
    const rig = await typedWithQuestion();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.keyboard('{Escape}');
    await close.settled;
    expect(close.prevented()).toBe(true);
    expect(tauri.destroy).not.toHaveBeenCalled();
    expect(nameField().value).toBe('OrderCreatedX');
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
  });

  it('the "Rename?" question was already open: close → "Cancel" keeps the text and the question', async () => {
    const rig = await typedWithQuestion();

    await rig.user.tab();
    expect(await screen.findByText(RENAME_QUESTION)).toBeTruthy();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await close.settled;
    expect(close.prevented()).toBe(true);
    expect(nameField().value).toBe('OrderCreatedX');
    expect(screen.getByText(RENAME_QUESTION)).toBeTruthy();
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
  });

  it('"Don\'t save": window destroyed, no file written, the draft is not in the document either', async () => {
    const rig = await typedWithQuestion();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-discard'));
    await close.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(rig.writes).toEqual([]);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
    // The screen still lives until the window is gone: leaving the field neither asks nor writes
    await rig.user.tab();
    await act(async () => {});
    expect(screen.queryByText(RENAME_QUESTION)).toBeNull();
    expect(rig.writes).toEqual([]);
  });

  it('"Save and close": the schema is saved, the window destroyed, the draft is not in the contracts file', async () => {
    const rig = await typedWithQuestion();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-save'));
    await close.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(rig.writes.length).toBeGreaterThan(0);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
  });

  it('the save of "Save and close" fails: the question again, "Cancel" → text stays, Tab asks "Rename?"', async () => {
    const rig = await typedWithQuestion();

    vi.spyOn(console, 'error').mockImplementation(() => {});
    rig.storage.failOn('writeText', { match: () => true, times: 1 });
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-save'));
    await waitFor(() => expect(screen.getByTestId('close-guard-cancel')).toBeTruthy());
    await waitFor(() =>
      expect(screen.getByTestId('close-guard-cancel').hasAttribute('disabled')).toBe(false),
    );
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await close.settled;
    expect(close.prevented()).toBe(true);
    expect(tauri.destroy).not.toHaveBeenCalled();
    expect(nameField().value).toBe('OrderCreatedX');
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
    await rig.user.click(nameField());
    await rig.user.tab();
    expect(await screen.findByText(RENAME_QUESTION)).toBeTruthy();
  });

  it('a second close request during the question is refused; "Cancel" on the first keeps text, ends hold', async () => {
    const rig = await typedWithQuestion();
    const first = requestClose();

    await screen.findByTestId('close-guard-dialog');
    // Not inside act(): a nested act() scope would leak into the next tests
    let isSecondPrevented = false;

    await tauri.listener!({
      preventDefault: () => {
        isSecondPrevented = true;
      },
      isPreventDefault: () => isSecondPrevented,
    });

    expect(isSecondPrevented).toBe(true);
    expect(screen.getAllByTestId('close-guard-dialog')).toHaveLength(1);
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await first.settled;
    expect(first.prevented()).toBe(true);
    expect(tauri.destroy).not.toHaveBeenCalled();
    expect(nameField().value).toBe('OrderCreatedX');
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    await rig.user.tab();
    expect(await screen.findByText(RENAME_QUESTION)).toBeTruthy();
  });

  it('destroy refused after "Don\'t save" (onCloseFailed): window stays, hold ends, Tab asks "Rename?"', async () => {
    const rig = await typedWithQuestion();

    tauri.destroy.mockRejectedValueOnce(new Error('refused'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-discard'));
    await close.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(nameField().value).toBe('OrderCreatedX');
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
    await rig.user.click(nameField());
    await rig.user.tab();
    expect(await screen.findByText(RENAME_QUESTION)).toBeTruthy();
  });
});

describe('the Channel field of the same group', () => {
  it('the Channel field, group of two: "Cancel" keeps the typed channel in the field, disk unchanged', async () => {
    const rig = await setup({ autosave: false, peer: 'OrderCreated' });

    await rig.dirtySchema();
    await rig.enter();
    const channel = screen.getByLabelText('Channel') as HTMLInputElement;

    await rig.user.type(channel, 'Z');
    expect(channel.value).toBe('ordersZ');
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await close.settled;
    expect(close.prevented()).toBe(true);
    expect(tauri.destroy).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Channel') as HTMLInputElement).value).toBe('ordersZ');
    expect(rig.writes).toEqual([]);
  });
});

describe('no question / group of one', () => {
  it('group > 1, nothing else unsaved: no question, destroyed, nothing written', async () => {
    const rig = await setup({ autosave: false, peer: 'OrderCreated' });

    await rig.enter();
    await rig.typeX();
    const close = requestClose();

    await close.settled;
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(rig.writes).toEqual([]);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
  });

  it('group of one, schema changed: question; "Cancel" → the name stays, one Ctrl+Z takes it back', async () => {
    const rig = await setup({ autosave: false, peer: 'Other' });

    await rig.dirtySchema();
    await rig.enter();
    await rig.typeX();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await close.settled;
    expect(tauri.destroy).not.toHaveBeenCalled();
    expect(nameField().value).toBe('OrderCreatedX');
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'Other']);
    await rig.user.click(document.body);
    await rig.user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(nameField().value).toBe('OrderCreated'));
  });

  it('group of one with a schema change: "Save and close" writes the typed name to the contracts', async () => {
    const rig = await setup({ autosave: false, peer: 'Other' });

    await rig.dirtySchema();
    await rig.enter();
    await rig.typeX();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-save'));
    await close.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreatedX', 'Other']);
  });
});

describe('exploratory: keyboard, overlay, repeated close, autosave on', () => {
  it("a click on the question's overlay never reverts the typed text while the window stays", async () => {
    const rig = await typedWithQuestion();
    const close = requestClose();
    const dialog = await screen.findByTestId('close-guard-dialog');

    // `body` has `pointer-events: none` under the modal question: a raw pointer press outside its content
    await act(async () => {
      fireEvent.pointerDown(document.body);
      fireEvent.pointerUp(document.body);
      fireEvent.click(document.body);
    });

    if (screen.queryByTestId('close-guard-dialog') !== null) {
      await rig.user.click(screen.getByTestId('close-guard-cancel'));
    }

    await close.settled;
    expect(dialog).toBeTruthy();
    expect(tauri.destroy).not.toHaveBeenCalled();
    expect(nameField().value).toBe('OrderCreatedX');
  });

  it('keyboard only: Tab to "Cancel" in the question, Enter: the typed text stays', async () => {
    const rig = await typedWithQuestion();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    const cancel = screen.getByTestId('close-guard-cancel');

    for (let i = 0; i < 4 && document.activeElement !== cancel; i++) {
      await rig.user.tab();
    }

    expect(document.activeElement).toBe(cancel);
    await rig.user.keyboard('{Enter}');
    await close.settled;
    expect(tauri.destroy).not.toHaveBeenCalled();
    expect(nameField().value).toBe('OrderCreatedX');
  });

  it('close, "Cancel", type more, close, "Cancel", close, "Don\'t save": text kept, never on disk', async () => {
    const rig = await typedWithQuestion();
    const first = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await first.settled;
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    await rig.typeMore('Y', 'OrderCreatedXY');
    const second = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await second.settled;
    expect(nameField().value).toBe('OrderCreatedXY');
    const third = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-discard'));
    await third.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
  });

  it('autosave on, schema change, group of two: schema written, no question, destroyed, draft not in the contracts', async () => {
    const rig = await setup({ autosave: true, peer: 'OrderCreated' });

    await rig.dirtySchema();
    await rig.enter();
    await rig.typeX();
    const close = requestClose();

    await close.settled;
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
  });
});
