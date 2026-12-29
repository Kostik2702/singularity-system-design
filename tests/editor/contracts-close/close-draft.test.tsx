// SSD-479 CT-T6: перенос свидетелей SSD-568 (тестер, $S/t552/copy/src/app/t568-close-draft.test.tsx, T1–T12) — путь
// закрытия окна Tauri (onCloseRequested) через настоящий охранник createCloseGuard/useCloseGuard; закрывают аудит S4
// close-draft.test.tsx:181 (самодельный слушатель вместо охранника). Смысл тестов не менялся, менялись только пути импорта.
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

    return (
      <button data-testid="pick-e2" onClick={() => select({ nodes: [], edges: ['e2'] })}>
        e2
      </button>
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

  return { user, namesOnDisk, enter, typeX, typeMore, cWrites, storage, cPath };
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

describe('SSD-568: Tauri close request with a typed queue message name (real guard)', () => {
  it('T1 group 1, autosave on: no question, window destroyed, name in file C', async () => {
    const rig = await setup(true, 'Other');

    await rig.enter();
    await rig.typeX();
    const close = requestClose();

    await close.settled;
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreatedX', 'Other']);
  });

  it('T2 group 1, autosave off: the question is asked; "Save" writes the name to C and closes', async () => {
    const rig = await setup(false, 'Other');

    await rig.enter();
    await rig.typeX();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-save'));
    await close.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreatedX', 'Other']);
  });

  it('T3 group 1, autosave off: "Discard" closes and C is untouched', async () => {
    const rig = await setup(false, 'Other');

    await rig.enter();
    await rig.typeX();
    const before = rig.cWrites();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-discard'));
    await close.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(rig.cWrites()).toBe(before);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'Other']);
  });

  it('T4 group 1, autosave off: "Cancel" keeps the window, C untouched, the field keeps the typed name; Ctrl+Z restores', async () => {
    const rig = await setup(false, 'Other');

    await rig.enter();
    await rig.typeX();
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await close.settled;
    expect(tauri.destroy).not.toHaveBeenCalled();
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'Other']);
    const field = screen.getByLabelText('Message name') as HTMLInputElement;

    expect(field.value).toBe('OrderCreatedX');
    // the draft was committed by the close request: one undo takes it back
    await rig.user.click(document.body);
    await rig.user.keyboard('{Control>}z{/Control}');
    await waitFor(() =>
      expect((screen.getByLabelText('Message name') as HTMLInputElement).value).toBe(
        'OrderCreated',
      ),
    );
    // and a second close asks nothing (nothing unsaved after undo)
    const again = requestClose();

    await again.settled;
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
  });

  it('T5 group > 1, autosave off: no question, window destroyed, both names unchanged, no rename question', async () => {
    const rig = await setup(false, 'OrderCreated');

    await rig.enter();
    await rig.typeX();
    const close = requestClose();

    await close.settled;
    await act(async () => {});
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(screen.queryByText(/Rename the message on/)).toBeNull();
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
  });

  it('T5c control: group > 1, Ctrl+S with the same draft DOES show the rename question (the absence query can find it)', async () => {
    const rig = await setup(false, 'OrderCreated');

    await rig.enter();
    await rig.typeX();
    await rig.user.keyboard('{Control>}s{/Control}');
    expect(await screen.findByText(/Rename the message on/)).not.toBeNull();
  });

  it('T6 group > 1, autosave on: no question, window destroyed, C not rewritten with a rename', async () => {
    const rig = await setup(true, 'OrderCreated');

    await rig.enter();
    await rig.typeX();
    const close = requestClose();

    await close.settled;
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
  });

  it('T7 exit the contracts view and enter again, type, close (autosave on): the name reaches C exactly once', async () => {
    const rig = await setup(true, 'Other');

    await rig.enter();
    await rig.user.click(screen.getByRole('button', { name: 'Alpha' }));
    await waitFor(() => expect(screen.queryByTestId('contracts-view')).toBeNull());
    await rig.enter();
    await rig.typeX();
    const close = requestClose();

    await close.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreatedX', 'Other']);
  });

  it('T8 no draft, contracts view open, autosave off: no question (the hook adds nothing unsaved)', async () => {
    const rig = await setup(false, 'Other');

    await rig.enter();
    const before = rig.cWrites();
    const close = requestClose();

    await close.settled;
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(rig.cWrites()).toBe(before);
  });

  it('T9 typed in contracts, left the view (field unmount commits), autosave off: the question is asked (control of the unmount path)', async () => {
    const rig = await setup(false, 'Other');

    await rig.enter();
    await rig.typeX();
    await rig.user.click(screen.getByRole('button', { name: 'Alpha' }));
    await waitFor(() => expect(screen.queryByTestId('contracts-view')).toBeNull());
    const close = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-save'));
    await close.settled;
    expect(await rig.namesOnDisk()).toEqual(['OrderCreatedX', 'Other']);
  });
});

describe('SSD-568 return: a second close request after the first one kept the window (group 1)', () => {
  it('T10 autosave off: close -> "Cancel" -> type again -> close -> "Save": C holds the SECOND draft', async () => {
    const rig = await setup(false, 'Other');

    await rig.enter();
    await rig.typeX();
    const first = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await first.settled;
    expect(first.prevented()).toBe(true);
    expect(tauri.destroy).not.toHaveBeenCalled();
    await rig.typeMore('Y', 'OrderCreatedXY');
    const second = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-save'));
    await second.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreatedXY', 'Other']);
  });

  it('T10b autosave off: close -> "Cancel" -> Ctrl+S (C = first draft) -> type again -> close: the question IS asked, "Save" -> C holds the SECOND draft', async () => {
    const rig = await setup(false, 'Other');

    await rig.enter();
    await rig.typeX();
    const first = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await first.settled;
    expect(first.prevented()).toBe(true);
    await rig.user.click(screen.getByLabelText('Message name'));
    await rig.user.keyboard('{Control>}s{/Control}');
    await waitFor(async () => expect(await rig.namesOnDisk()).toEqual(['OrderCreatedX', 'Other']));
    await rig.typeMore('Y', 'OrderCreatedXY');
    const second = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-save'));
    await second.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreatedXY', 'Other']);
  });

  it('T11 autosave on, the first write of C fails: question -> "Cancel" -> type again -> close: no question, C holds the SECOND draft', async () => {
    const rig = await setup(true, 'Other');

    await rig.enter();
    await rig.typeX();
    rig.storage.failOn('writeText', (p) => p === rig.cPath, 1);
    const first = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await rig.user.click(screen.getByTestId('close-guard-cancel'));
    await first.settled;
    expect(first.prevented()).toBe(true);
    expect(tauri.destroy).not.toHaveBeenCalled();
    await rig.typeMore('Y', 'OrderCreatedXY');
    const second = requestClose();

    await second.settled;
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreatedXY', 'Other']);
  });

  it('T12 autosave on, destroy() refused: the window stays -> type again -> close: C holds the SECOND draft', async () => {
    const rig = await setup(true, 'Other');

    await rig.enter();
    await rig.typeX();
    tauri.destroy.mockRejectedValueOnce(new Error('refused'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = requestClose();

    await first.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreatedX', 'Other']);
    await rig.typeMore('Y', 'OrderCreatedXY');
    const second = requestClose();

    await second.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(2);
    expect(await rig.namesOnDisk()).toEqual(['OrderCreatedXY', 'Other']);
  });
});
