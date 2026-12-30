import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorSession } from '@/common/types/features/editor/editor-session';
import { useEditor } from '@/editor';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { unwrap } from '@/storage/testing/results';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from './editor-screen';
import { SavedApartWindow } from './saved-apart';

function ignore() {}

// jsdom has no layout engine for React Flow; the stub has one button that edits the sheet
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

const REMOVED = /was removed from the project outside this window/;

async function createStage(autosave = false) {
  const storage = new MemoryStorage();
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));

  for (const name of ['X', 'Z']) {
    project = unwrap(await createSchema({ adapter: storage, project }, name)).project;
  }

  const MANIFEST = `${project.dir}/project.json`;
  const sheetPathX = `${project.dir}/schemas/x.json`;

  render(
    <AppContextProvider
      value={fakeAppContext({ storage, settings: { ...DEFAULT_SETTINGS, autosave } })}
    >
      <EditorScreen dir={project.dir} onBack={ignore} />
    </AppContextProvider>,
  );
  await screen.findByText('edit sheet');
  const manifest = await storage.readText(MANIFEST);
  const file = await storage.readText(sheetPathX);
  const user = userEvent.setup();

  return {
    storage,
    user,
    schemaPathX: sheetPathX,
    MANIFEST,
    manifest,
    file,
    /** Git or another window took X out of the project. */
    drop: async () => {
      const raw = JSON.parse(manifest) as { schemas: { name: string }[] };

      raw.schemas = raw.schemas.filter((schema) => schema.name !== 'X');
      await storage.writeText(MANIFEST, JSON.stringify(raw));
      await storage.remove(sheetPathX);
    },
    /** Renames the other schema: the write tells the window that X is gone. */
    learn: async () => {
      await user.click(screen.getAllByRole('button', { name: 'Rename' })[1]!);
      await user.keyboard('Zed{Enter}');
      await screen.findByRole('button', { name: 'Zed' });
    },
    editAndSave: async () => {
      await user.click(screen.getByText('edit sheet'));
      await user.click(screen.getByTestId('btn-save'));
    },
  };
}

function quiet() {
  return act(() => new Promise((resolve) => setTimeout(resolve, 600)));
}

function saveButton() {
  return screen.findByRole('button', { name: 'Save diagram' });
}

describe('the lost open schema without edits (FR-12, FR-20)', () => {
  it('has a bar whose button writes it back, with no window after it', async () => {
    const stage = await createStage();

    await stage.drop();
    await stage.learn();
    await stage.user.click(await saveButton());
    await waitFor(async () => expect(await stage.storage.exists(stage.schemaPathX)).toBe(true));
    await waitFor(() => expect(screen.queryByText(REMOVED)).toBeNull());
    await quiet();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves the files of one that is back on disk alone (G-44)', async () => {
    const stage = await createStage();

    await stage.drop();
    await stage.learn();
    const button = await saveButton();
    const other = stage.file.replace('"X"', '"Returned"');

    await stage.storage.writeText(stage.MANIFEST, stage.manifest);
    await stage.storage.writeText(stage.schemaPathX, other);
    await stage.user.click(button);
    await waitFor(() => expect(screen.queryByText(REMOVED)).toBeNull());
    expect(await stage.storage.readText(stage.schemaPathX)).toBe(other);
    expect(await stage.storage.readText(stage.MANIFEST)).toBe(stage.manifest);
  });

  it('closes by its cross until the next loss', async () => {
    const stage = await createStage();

    await stage.drop();
    await stage.learn();
    await saveButton();
    await stage.user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(REMOVED)).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('the window "saved separately" (FR-11, FR-16 to FR-18)', () => {
  it('comes after the write that brought the schema back, and "Keep" only closes it', async () => {
    const stage = await createStage();

    await stage.drop();
    await stage.editAndSave();
    expect((await screen.findByRole('dialog', {}, { timeout: 2000 })).textContent).toContain('“X”');
    const keep = screen.getByRole('button', { name: 'Keep' });

    expect(document.activeElement).toBe(keep);
    await stage.user.click(keep);
    await quiet();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await stage.storage.exists(stage.schemaPathX)).toBe(true);
  });

  it('waits while the focus is in a text field', async () => {
    const stage = await createStage(true);

    await stage.drop();
    await stage.user.click(screen.getByText('edit sheet'));
    await stage.user.click(screen.getByRole('button', { name: 'New diagram' }));
    await waitFor(async () => expect(await stage.storage.exists(stage.schemaPathX)).toBe(true), {
      timeout: 3000,
    });
    await quiet();
    expect(screen.queryByRole('dialog')).toBeNull();
    await stage.user.keyboard('{Escape}');
    expect(await screen.findByRole('dialog', {}, { timeout: 2000 })).toBeTruthy();
  });

  it('"Delete diagram" asks the usual question and deletes it', async () => {
    const stage = await createStage();

    await stage.drop();
    await stage.editAndSave();
    await stage.user.click(
      await screen.findByRole('button', { name: 'Delete diagram' }, { timeout: 2000 }),
    );
    await stage.user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect(await stage.storage.exists(stage.schemaPathX)).toBe(false));
    // the open one is gone and its neighbour opened: the focus is on that row, as after a delete from the list
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Z' })),
    );
  });

  it.each(['Keep', 'Delete diagram'])(
    '"%s" ignores the second click of a double one (FR-17)',
    async (name) => {
      const stage = await createStage();

      await stage.drop();
      await stage.editAndSave();
      const button = await screen.findByRole('button', { name }, { timeout: 2000 });

      fireEvent.click(button, { detail: 2 });
      // the delete question comes some ticks after the click
      await quiet();
      expect(screen.getByRole('button', { name })).toBe(button);
      expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
      await stage.user.click(button);
      await quiet();
      expect(screen.queryByRole('button', { name })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Delete' }) !== null).toBe(name !== 'Keep');
    },
  );
});

describe('a write holds the window only when its own schema is open (SSD-835, G-54)', () => {
  /** The window about `x`, with the schema `open` on the sheet and its save refused. */
  async function refusedOn(open: string) {
    const model = {
      returned: ['x'],
      session: { schemaId: open, persistence: { status: 'error' } },
      isBusy: false,
      isClosing: false,
      project: { manifest: { schemas: [{ id: 'x', name: 'X' }] } },
    } as unknown as EditorSession;

    render(
      <AppContextProvider value={fakeAppContext({ storage: new MemoryStorage() })}>
        <SavedApartWindow model={model} lacksContracts={() => Promise.resolve(false)} />
      </AppContextProvider>,
    );
    await quiet();
  }

  it('the refusal of another one does not', async () => {
    await refusedOn('y');
    expect(screen.getByRole('dialog').textContent).toContain('“X”');
  });

  it('its own does', async () => {
    await refusedOn('x');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
