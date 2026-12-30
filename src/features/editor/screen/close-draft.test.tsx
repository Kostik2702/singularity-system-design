import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { useEditor } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts } from '@/storage/serialization';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from './editor-screen';

// FR-98 at the close of the window (SSD-552): a name or channel of a queue message that is typed and not left.
// The guard of the window (src/app) asks `hasUnsavedChanges` / `flush` of the registered work; here the test
// asks the same, in the same order: the guard's `beforeunload` listener stands on the window before the
// contracts view mounts, as in the app.

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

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

beforeAll(() => initI18n('en'));
afterEach(cleanup);

const same = { title: 'Created', payload: [{ id: 'p1', name: 'orderId', type: 'string' }] };

function message(id: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    ...extra,
  };
}

/** A -e2-> Q -e3-> C; `peer`: the name of the message of e3 (the same name and body make a group of two). */
async function open({ autosave, peer }: { autosave: boolean; peer: string }) {
  const storage = new MemoryStorage();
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
      { id: 'e2', type: 'async', from: { node: 'a' }, to: { node: 'q' }, contractCount: 1 },
      { id: 'e3', type: 'async', from: { node: 'q' }, to: { node: 'c' }, contractCount: 1 },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, q: { x: 100, y: 0 }, c: { x: 200, y: 0 } },
      edges: { e2: { waypoints: [] }, e3: { waypoints: [] } },
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema));
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );

  await storage.writeText(
    contractsPath,
    serializeContracts({
      formatVersion: 1,
      schemaId: added.schema.id,
      edges: {
        e2: [message('m1', 'OrderCreated', same)],
        e3: [message('m2', peer, peer === 'OrderCreated' ? same : { title: 'x' })],
      },
    } as never),
  );

  let work: UnsavedWork | null = null;
  // The guard of the window listens first, and in Chrome the listeners of the window run in the order they were
  // added whatever the phase (probe T547b-E7), so the test puts its listener the way that order is seen: the same
  // phase as the one of the contracts view, earlier.
  const unload = (event: Event) => {
    if (work?.hasUnsavedChanges()) {
      event.preventDefault();
    }
  };

  window.addEventListener('beforeunload', unload, true);
  render(
    <AppContextProvider
      value={fakeAppContext({
        storage,
        settings: { ...fakeAppContext().settings, autosave },
        setUnsavedWork: (next) => {
          work = next;
        },
      })}
    >
      <EditorScreen dir={project.dir} onBack={vi.fn()} />
    </AppContextProvider>,
  );
  await screen.findByTestId('pick-e2');
  const user = userEvent.setup();

  await user.click(screen.getByTestId('pick-e2'));
  await user.click(screen.getByTestId('contracts-entry'));
  const row = await screen.findByTestId('contract-row');

  await user.click(row.querySelector<HTMLElement>('[data-row-key]')!);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const name = screen.getByLabelText('Message name') as HTMLInputElement;

  await user.type(name, 'X');
  expect(name.value).toBe('OrderCreatedX');
  const closeRequest = async () => {
    await work!.flush();

    return work!.hasUnsavedChanges();
  };

  const beforeUnload = () => {
    const event = new Event('beforeunload', { cancelable: true });

    window.dispatchEvent(event);

    return event.defaultPrevented;
  };

  const namesOnDisk = async () => {
    const text = await storage.readText(contractsPath);
    const file = JSON.parse(text) as { edges: Record<string, { name: string }[]> };

    return [file.edges['e2']![0]!.name, file.edges['e3']![0]!.name];
  };

  return {
    storage,
    closeRequest,
    beforeUnload,
    namesOnDisk,
    removeUnload: () => window.removeEventListener('beforeunload', unload, true),
  };
}

describe('закрытие окна с черновиком имени сообщения очереди (SSD-552, FR-98)', () => {
  it('группа 1, браузер: первый beforeunload уже предупреждает (охранник видит черновик)', async () => {
    const world = await open({ autosave: false, peer: 'Other' });

    try {
      expect(world.beforeUnload()).toBe(true);
    } finally {
      world.removeUnload();
    }
  });

  it('группа 1, окно Tauri, автосохранение: после запроса закрытия имя в файле C, несохранённого нет', async () => {
    const world = await open({ autosave: true, peer: 'Other' });

    try {
      expect(await world.closeRequest()).toBe(false);
      await waitFor(async () =>
        expect(await world.namesOnDisk()).toEqual(['OrderCreatedX', 'Other']),
      );
    } finally {
      world.removeUnload();
    }
  });

  it('группа 1, окно Tauri, без автосохранения: правка набранного считается несохранённой', async () => {
    const world = await open({ autosave: false, peer: 'Other' });

    try {
      expect(await world.closeRequest()).toBe(true);
      expect(await world.namesOnDisk()).toEqual(['OrderCreated', 'Other']);
    } finally {
      world.removeUnload();
    }
  });

  it('группа > 1: молча как «Вернуть» - ни предупреждения, ни переименования ни одного из двух', async () => {
    const world = await open({ autosave: true, peer: 'OrderCreated' });

    try {
      expect(world.beforeUnload()).toBe(false);
      expect(await world.closeRequest()).toBe(false);
      expect(await world.namesOnDisk()).toEqual(['OrderCreated', 'OrderCreated']);
      // no question «Rename on 2 connections?» either: the draft goes away as «Revert»
      await act(async () => {});
      expect(screen.queryByText(/Rename the message on/)).toBeNull();
    } finally {
      world.removeUnload();
    }
  });

  it('контроль: без черновика (поле не тронуто) ничего не несохранено', async () => {
    const world = await open({ autosave: false, peer: 'Other' });

    try {
      // the draft is put back: the field holds what the document holds
      await userEvent.setup().type(screen.getByLabelText('Message name'), '{Backspace}');
      expect(world.beforeUnload()).toBe(false);
    } finally {
      world.removeUnload();
    }
  });
});
