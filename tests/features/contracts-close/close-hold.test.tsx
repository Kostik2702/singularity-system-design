// SSD-590 (tester, check of SSD-587): FR-98 - a draft of a queue message Name of a group > 1 lives through the
// question of the Tauri close guard. Real path: platform, registry, guard, dialog, editor screen with the contracts
// view (harness taken from tests/editor/contracts-close/close-draft.test.tsx, SSD-568/SSD-479). Oracles come from the
// criteria 1-6 of SSD-587 (brief-w7) and review-epic.md R2-4, not from the code under test.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Platform } from '../../../src/common/types/app/platform';
import { useEditor } from '../../../src/editor';
import { AppContextProvider } from '../../../src/features/app-context';
import { fakeAppContext } from '../../../src/features/app-context/test-support';
import { EditorScreen } from '../../../src/features/editor/screen';
import { initI18n } from '../../../src/i18n';
import { blankSchema } from '../../../src/model/fixtures';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import {
  contractsFileOf,
  createProject,
  createSchema,
  saveSchema,
} from '../../../src/storage/projects';
import { serializeContracts } from '../../../src/storage/serialization';
import { DEFAULT_SETTINGS } from '../../../src/storage/settings';
import { ScriptedStorage } from '../../../src/storage/testing/scripted-storage';
import { unwrap } from '../../../src/storage/testing/results';
import { CloseGuardDialog } from '../../../src/app/close-guard-dialog';
import { loadPlatform } from '../../../src/app/platform';
import { useCloseGuard } from '../../../src/app/use-close-guard';
import { useSettingsStore } from '../../../src/app/use-settings-store';
import { useUnsavedWorkRegistry } from '../../../src/app/use-unsaved-work-registry';

// SSD-568 (tester): the REAL close path of the Tauri window — platform, registry, guard, dialog, editor screen with
// the contracts view. Only the Tauri window is replaced (handler, then destroy() unless prevented).
// Oracles come from the criteria of SSD-552 and the owner decision (group > 1 at close: silently as "Revert").

type CloseEvent = { preventDefault(): void; isPreventDefault(): boolean };
const tauri = vi.hoisted(() => ({
  listener: null as null | ((event: CloseEvent) => Promise<void>),
  destroy: vi.fn<() => Promise<void>>(),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: (event: CloseEvent) => Promise<void>) => {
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
vi.mock('../../../src/storage/adapters/tauri', async () => {
  const { MemoryStorage: Memory } =
    await import('../../../src/storage/adapters/memory/memory-storage');

  return { createTauriStorage: () => new Memory() };
});
vi.mock('../../../src/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/canvas')>();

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
// A test that fails while a close request is still inside act() leaves React's act scope open, and every
// later test then renders with its effects never flushed (the cascade at :153). Answer an open question
// with "Cancel", then await every request made by the test before unmounting.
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

function Harness(props: {
  platform: Platform;
  storage: ScriptedStorage;
  dir: string;
  autosave: boolean;
}) {
  const initial = { ...DEFAULT_SETTINGS, autosave: props.autosave };
  const settings = useSettingsStore(props.platform, initial);
  const registry = useUnsavedWorkRegistry();
  const guard = useCloseGuard(props.platform, registry, settings);

  return (
    <>
      <AppContextProvider
        value={fakeAppContext({
          storage: props.storage,
          settings: initial,
          setUnsavedWork: registry.setUnsavedWork,
        })}
      >
        <EditorScreen dir={props.dir} onBack={() => {}} />
      </AppContextProvider>
      <CloseGuardDialog guard={guard} />
    </>
  );
}

const body = {
  title: 'Created',
  payload: [{ id: 'p1', name: 'orderId', type: 'string' }],
};
const message = (id: string, name: string, extra: Record<string, unknown>) => ({
  id,
  form: 'async',
  name,
  channel: 'orders',
  direction: 'forward',
  ...extra,
});

/** A -e2-> Q -e3-> C. peer === 'OrderCreated' -> a group of two (same name and body). */
async function setup(autosave: boolean, peer: string) {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project = unwrap(await createProject(storage, '/p', 'Chat'));
  const added = unwrap(await createSchema(storage, project, 'Alpha'));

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

  project = unwrap(await saveSchema(storage, project, schema));
  const cPath = storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file));

  await storage.writeText(
    cPath,
    serializeContracts({
      formatVersion: 1,
      schemaId: added.schema.id,
      edges: {
        e2: [message('m1', 'OrderCreated', body)],
        e3: [message('m2', peer, peer === 'OrderCreated' ? body : { title: 'x' })],
      },
    } as never),
  );
  const writes: string[] = [];
  const write = storage.writeText.bind(storage);

  vi.spyOn(storage, 'writeText').mockImplementation(async (path: string, text: string) => {
    writes.push(path);

    return write(path, text);
  });
  const platform = await loadPlatform();

  expect(platform.kind).toBe('tauri');
  render(<Harness platform={platform} storage={storage} dir={project.dir} autosave={autosave} />);
  await vi.waitFor(() => expect(tauri.listener).not.toBeNull());
  const user = userEvent.setup();
  const namesOnDisk = async () => {
    const file = JSON.parse(await storage.readText(cPath)) as {
      edges: Record<string, { name: string }[]>;
    };

    return [file.edges['e2']![0]!.name, file.edges['e3']![0]!.name];
  };

  const enter = async () => {
    await user.click(await screen.findByTestId('pick-e2'));
    await user.click(await screen.findByTestId('contracts-entry'));
    const row = await screen.findByTestId('contract-row');

    await user.click(row.querySelector<HTMLElement>('[data-row-key]')!);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
  };

  const typeX = async () => {
    const name = screen.getByLabelText('Message name') as HTMLInputElement;

    await user.type(name, 'X');
    expect(name.value).toBe('OrderCreatedX');

    return name;
  };

  const typeMore = async (more: string, expected: string) => {
    const name = screen.getByLabelText('Message name') as HTMLInputElement;

    await user.type(name, more);
    expect(name.value).toBe(expected);
  };

  const cWrites = () => writes.filter((p) => p === cPath).length;
  /** A second unsaved change (schema), so that the close asks; made on the sheet before the contracts view. */
  const dirtySchema = async () => {
    await user.click(await screen.findByTestId('dirty-schema'));
  };

  return {
    user,
    namesOnDisk,
    enter,
    typeX,
    typeMore,
    cWrites,
    storage,
    cPath,
    writes,
    dirtySchema,
  };
}

function requestClose() {
  let prevented = false;
  const event: CloseEvent = {
    preventDefault: () => {
      prevented = true;
    },
    isPreventDefault: () => prevented,
  };
  const settled = act(async () => {
    await tauri.listener!(event);
  });

  pendingCloses.push(settled);

  return { settled, prevented: () => prevented };
}

const RENAME_Q = /Rename the message on 2 connections/;
const nameField = () => screen.getByLabelText('Message name') as HTMLInputElement;

/** Group of two, autosave off, a schema change unsaved, 'X' typed into the Name; the field keeps the focus. */
async function typedWithQuestion() {
  const rig = await setup(false, 'OrderCreated');

  await rig.dirtySchema();
  await rig.enter();
  const field = await rig.typeX();

  expect(document.activeElement).toBe(field);
  expect(screen.queryByText(RENAME_Q)).toBeNull();

  return rig;
}

describe('SSD-590: group > 1, the close question is asked (crit. 1, 2, R2-4)', () => {
  it('H1 crit.1 "Cancel" (mouse): window open, the typed text in the field, focus back in the field, disk unchanged; Tab then asks "Rename?"', async () => {
    const rig = await typedWithQuestion();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    // the guard question took the focus away from the field
    expect(document.activeElement).not.toBe(nameField());
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await close.settled;
    expect(close.prevented()).toBe(true);
    expect(tauri.destroy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(nameField().value).toBe('OrderCreatedX');
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    expect(screen.queryByText(RENAME_Q)).toBeNull();
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
    expect(rig.writes).toEqual([]);
    // the hold is let go: leaving the field asks as before
    await rig.user.tab();
    expect(await screen.findByText(RENAME_Q)).toBeTruthy();
    expect(nameField().value).toBe('OrderCreatedX');
  });

  it('H2 crit.1 "Cancel" by Escape (keyboard): the typed text stays in the field', async () => {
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

  it('H3 crit.1 the "Rename?" question was already open: close -> "Cancel" keeps the text AND the question', async () => {
    const rig = await typedWithQuestion();

    await rig.user.tab();
    expect(await screen.findByText(RENAME_Q)).toBeTruthy();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await close.settled;
    expect(close.prevented()).toBe(true);
    expect(nameField().value).toBe('OrderCreatedX');
    expect(screen.getByText(RENAME_Q)).toBeTruthy();
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
  });

  it('H4 crit.2 "Don\'t save": window destroyed, no file written, the draft is not in the document either', async () => {
    const rig = await typedWithQuestion();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-discard'));
    await close.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(rig.writes).toEqual([]);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
    // the screen still lives until the window is gone: leaving the field neither asks nor writes
    await rig.user.tab();
    await act(async () => {});
    expect(screen.queryByText(RENAME_Q)).toBeNull();
    expect(rig.writes).toEqual([]);
  });

  it('H5 crit.2 "Save and close": the schema is saved, the window destroyed, the draft is NOT in file C', async () => {
    const rig = await typedWithQuestion();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-save'));
    await close.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(rig.writes.length).toBeGreaterThan(0);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
  });

  it('H6 the save of "Save and close" fails: the question again, "Cancel" -> the text in the field, Tab asks "Rename?"', async () => {
    const rig = await typedWithQuestion();

    vi.spyOn(console, 'error').mockImplementation(() => {});
    rig.storage.failOn('writeText', () => true, 1);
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
    expect(await screen.findByText(RENAME_Q)).toBeTruthy();
  });

  it('H7 a second close request while the question is open: refused at once; "Cancel" on the first keeps the text and lets the hold go', async () => {
    const rig = await typedWithQuestion();
    const first = requestClose();

    await screen.findByTestId('close-guard-dialog');
    // not inside act(): a nested act() scope would leak into the next tests
    let secondPrevented = false;

    await tauri.listener!({
      preventDefault: () => {
        secondPrevented = true;
      },
      isPreventDefault: () => secondPrevented,
    });
    expect(secondPrevented).toBe(true);
    expect(screen.getAllByTestId('close-guard-dialog')).toHaveLength(1);
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await first.settled;
    expect(first.prevented()).toBe(true);
    expect(tauri.destroy).not.toHaveBeenCalled();
    expect(nameField().value).toBe('OrderCreatedX');
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    await rig.user.tab();
    expect(await screen.findByText(RENAME_Q)).toBeTruthy();
  });

  it('H8 destroy() refused after "Don\'t save" (onCloseFailed): the window stays; the hold is let go, Tab asks "Rename?"', async () => {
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
    expect(await screen.findByText(RENAME_Q)).toBeTruthy();
  });
});

describe('SSD-590: the Channel field of the same group (crit. 1)', () => {
  it('H12 crit.1 Channel, group 2: "Cancel" keeps the typed channel in the field, disk unchanged', async () => {
    const rig = await setup(false, 'OrderCreated');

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

describe('SSD-590: no question / group 1 (crit. 3, 5)', () => {
  it('H9 crit.3 group > 1, nothing else unsaved: no question, destroyed, nothing written', async () => {
    const rig = await setup(false, 'OrderCreated');

    await rig.enter();
    await rig.typeX();
    const close = requestClose();

    await close.settled;
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(rig.writes).toEqual([]);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
  });

  it('H10 crit.5 group 1 with a schema change: question; "Cancel" -> the name stays put in the document, one Ctrl+Z takes it back', async () => {
    const rig = await setup(false, 'Other');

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

  it('H11 crit.5 group 1 with a schema change: "Save and close" writes the typed name to C', async () => {
    const rig = await setup(false, 'Other');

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

describe('SSD-590 exploratory: keyboard, overlay, repeated close, autosave on', () => {
  it('X1 a click on the overlay of the question: the window stays or closes, but the typed text is never reverted while it stays', async () => {
    const rig = await typedWithQuestion();
    const close = requestClose();
    const dialog = await screen.findByTestId('close-guard-dialog');

    // body has pointer-events: none under the modal question: a raw pointer press outside its content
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

  it('X2 keyboard only: Tab to "Cancel" in the question, Enter: the typed text stays', async () => {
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

  it('X3 close -> "Cancel" -> type more -> close -> "Cancel" -> close -> "Don\'t save": text kept each time, never on disk', async () => {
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

  it('X4 autosave on, schema change, group 2: the schema is written, no question, destroyed, the draft not in C', async () => {
    const rig = await setup(true, 'OrderCreated');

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
