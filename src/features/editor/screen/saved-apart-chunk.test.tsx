import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { unwrap } from '@/storage/testing/results';
import { useEditor } from '@/editor';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ignoreCall } from '@/features/editor/test-support';
import { EditorScreen } from './editor-screen';

// the code of the window does not come
vi.mock('./saved-apart', () => {
  throw new Error('chunk');
});

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  function Canvas() {
    const dispatch = useEditor((state) => state.dispatch);

    return (
      <button type="button" onClick={() => dispatch({ type: 'renameSchema', name: 'Edited' })}>
        edit sheet
      </button>
    );
  }

  return { ...original, Canvas };
});

beforeAll(() => initI18n('en'));
afterEach(cleanup);

/** X with a link that has contracts, and Z; autosave off; X open. */
async function createStage() {
  const storage = new MemoryStorage();
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));

  for (const name of ['X', 'Z']) {
    project = unwrap(await createSchema({ adapter: storage, project }, name)).project;
  }

  const MANIFEST = `${project.dir}/project.json`;
  const sheetPathX = `${project.dir}/schemas/x.json`;
  const sheet = JSON.parse(await storage.readText(sheetPathX)) as Record<string, unknown>;

  await storage.writeText(
    sheetPathX,
    JSON.stringify({
      ...sheet,
      nodes: [
        { id: 'n_1', type: 'client', name: 'Web' },
        { id: 'n_2', type: 'service', name: 'API' },
      ],
      edges: [
        { id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_2' }, contractCount: 1 },
      ],
      layout: {
        nodes: { n_1: { x: 0, y: 0 }, n_2: { x: 240, y: 0 } },
        edges: { e_1: { waypoints: [] } },
      },
    }),
  );
  render(
    <AppContextProvider
      value={fakeAppContext({ storage, settings: { ...DEFAULT_SETTINGS, autosave: false } })}
    >
      <EditorScreen dir={project.dir} onBack={ignoreCall} />
    </AppContextProvider>,
  );
  await screen.findByText('edit sheet');
  const user = userEvent.setup();

  return {
    storage,
    user,
    schemaPathX: sheetPathX,
    drop: async () => {
      const raw = JSON.parse(await storage.readText(MANIFEST)) as { schemas: { name: string }[] };

      raw.schemas = raw.schemas.filter((schema) => schema.name !== 'X');
      await storage.writeText(MANIFEST, JSON.stringify(raw));
      await storage.remove(sheetPathX);
    },
  };
}

describe('the code of the window does not come (SSD-835)', () => {
  it('the bar of the lost schema keeps its button, and it saves (FR-12)', async () => {
    const stage = await createStage();

    await stage.drop();
    await stage.user.click(screen.getAllByRole('button', { name: 'Rename' })[1]!);
    await stage.user.keyboard('Zed{Enter}');
    await stage.user.click(await screen.findByRole('button', { name: 'Save diagram' }));
    await waitFor(async () => expect(await stage.storage.exists(stage.schemaPathX)).toBe(true));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save diagram' })).toBeNull());
  });

  it('the text stands without the second phrase when the contracts file cannot be looked for', async () => {
    const stage = await createStage();
    const exists = stage.storage.exists.bind(stage.storage);
    let refused = 0;

    stage.storage.exists = (path) => {
      if (!path.endsWith('.contracts.json')) {
        return exists(path);
      }

      refused += 1;

      return Promise.reject(new Error('gone'));
    };

    await stage.drop();
    await stage.user.click(screen.getByText('edit sheet'));
    await stage.user.click(screen.getByTestId('btn-save'));
    const bar = await screen.findByText(/was removed from the project outside this window/);

    await waitFor(() => expect(refused).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(bar.textContent).not.toContain('contracts were not restored');
  });
});
