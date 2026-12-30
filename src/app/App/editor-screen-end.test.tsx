import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloseRequestHandler, Platform } from '@/common/types/app/platform';
import type { AppContextValue } from '@/common/types/features/app-context/app-context';
import type { Settings } from '@/common/types/storage/settings';
import { useAppContext } from '@/features/app-context';
import { drainInAct, makePlatform, SETTINGS_PATH } from '@/features/app-context/test-support';
import { i18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, openProject } from '@/storage/projects';
import { App } from '@/app/App';
import { sheet } from '@/app/testing/failing-canvas';
import { loader, seed, resetPage } from './testing/app-launch';

let captured: AppContextValue | null = null;

function Capture() {
  const value = useAppContext();

  useEffect(() => {
    captured = value;
  });

  return null;
}

// The probe stands next to the screens, inside the provider, to reach the context value.
vi.mock('@/features/projects', async (original) =>
  (await import('./testing/app-launch')).probedProjects(await original(), Capture),
);

vi.mock('@/canvas', async (original) =>
  (await import('@/app/testing/failing-canvas')).failingCanvas(await original()),
);

beforeEach(() => {
  captured = null;
});

beforeEach(resetPage);

afterEach(cleanup);

describe('closing the window around the end of an editor screen', () => {
  const ROOT = '/docs/singularity-system-design';

  beforeAll(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function openEditor(settings: Partial<Settings>) {
    const storage = await seed(settings);
    const created = await createProject(storage, { root: ROOT, name: 'Alpha' });

    if (!created.ok) {
      throw new Error('setup');
    }

    const made = await createSchema({ adapter: storage, project: created.value }, 'Main');

    if (!made.ok) {
      throw new Error('setup');
    }

    let handler: CloseRequestHandler | null = null;
    const platform: Platform = {
      ...makePlatform(storage),
      onCloseRequested: async (closeHandler) => {
        handler = closeHandler;

        return () => {};
      },
    };

    render(<App platform={loader(platform)} />);
    await userEvent.click(await screen.findByTestId('project-row'));
    await screen.findByTestId('title-block');
    await waitFor(() => expect(handler).not.toBeNull());
    const close = () => {
      const request = { preventDefault: vi.fn() };
      let isSettled = false;
      const done = handler!(request).then(() => {
        isSettled = true;
      });

      return { request, done, settled: () => isSettled };
    };

    const drain = drainInAct;
    const savedNodes = async () => {
      const manifest = JSON.parse(await storage.readText(`${created.value.dir}/project.json`));
      const entry = manifest.schemas.find(
        (schema: { id: string }) => schema.id === made.value.schema.id,
      );
      const file = JSON.parse(await storage.readText(`${created.value.dir}/${entry.file}`));

      return file.nodes.length as number;
    };

    return { storage, close, drain, savedNodes };
  }

  /** The sheet fails with a node added: the editor screen unmounts with that node unsaved. */
  async function crashWithNode() {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sheet.crash = true;
    const palette = screen
      .getAllByTestId('palette-item')
      .find((element) => element.getAttribute('data-node-type') === 'service') as HTMLElement;

    palette.focus();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('alert');
  }

  it('the window waits for the final write of the screen that has gone', async () => {
    const { storage, close, drain, savedNodes } = await openEditor({ autosave: true });
    let release = () => {};
    let reached = () => {};
    const open = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const original = storage.writeText.bind(storage);
    const spy = vi.spyOn(storage, 'writeText').mockImplementation(async (path, text) => {
      if (path !== SETTINGS_PATH) {
        spy.mockImplementation(original);
        reached();
        await open;
      }

      return original(path, text);
    });

    await crashWithNode();
    await started;

    const request = close();

    await drain();
    expect(request.settled()).toBe(false);
    expect(await savedNodes()).toBe(0);

    await act(async () => {
      release();
      await request.done;
    });

    expect(request.request.preventDefault).not.toHaveBeenCalled();
    expect(await savedNodes()).toBe(1);
  });

  describe.each(['en', 'ru'] as const)('a failed final write, language %s', (language) => {
    it('is shown after the screen has gone, and "Done" dismisses it', async () => {
      const { storage } = await openEditor({ autosave: true, language });

      storage.failNextWrite();
      await crashWithNode();
      const description = await screen.findByTestId('left-unsaved-dialog');

      expect(description.textContent).toBe(i18n.t('closing.leftDescription'));
      expect(screen.getByRole('dialog').textContent).toContain(i18n.t('closing.leftTitle'));
      expect(screen.getByRole('dialog').textContent).toContain(
        i18n.t('errors.writeFailed', { path: '' }),
      );
      await userEvent.click(screen.getByRole('button', { name: i18n.t('common.done') }));
      await waitFor(() => expect(screen.queryByTestId('left-unsaved-dialog')).toBeNull());
    });
  });

  describe('a registered work with a failed write, handed over through the app context', () => {
    async function withFailedWork() {
      const storage = await seed({ autosave: true });

      render(<App platform={loader(makePlatform(storage))} />);
      await screen.findByRole('heading', { name: 'Projects' });
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const work = {
        hasUnsavedChanges: () => true,
        lastError: () => new Error('write failed'),
        flush: vi.fn(() => gate),
        save: vi.fn(async () => {}),
        freeze: vi.fn(),
        unfreeze: vi.fn(),
      };
      const finish = async () => {
        await act(async () => {
          release();

          for (let i = 0; i < 50; i += 1) {
            await Promise.resolve();
          }
        });
      };

      return { work, finish };
    }

    it('the screen is gone and the work is not registered again: the dialog is shown', async () => {
      const { work, finish } = await withFailedWork();

      act(() => captured!.setUnsavedWork(work));
      act(() => captured!.setUnsavedWork(null));
      await finish();
      expect(screen.getByTestId('left-unsaved-dialog')).toBeTruthy();
    });

    it('the same work is registered again at once (StrictMode): no dialog', async () => {
      const { work, finish } = await withFailedWork();

      act(() => captured!.setUnsavedWork(work));

      act(() => {
        captured!.setUnsavedWork(null);
        captured!.setUnsavedWork(work);
      });

      expect(work.flush).toHaveBeenCalledTimes(1);
      await finish();
      expect(screen.queryByTestId('left-unsaved-dialog')).toBeNull();
    });
  });

  it('nothing is shown when the screen went away without a failed write', async () => {
    const { drain } = await openEditor({ autosave: false });

    await crashWithNode();
    await drain();
    expect(screen.queryByTestId('left-unsaved-dialog')).toBeNull();
  });

  it('a rename that fails after the close request: the window is not closed silently', async () => {
    const { storage, close, drain } = await openEditor({ autosave: false });
    // The rename writes the schema file first, then project.json: hold the second write
    let release = () => {};
    let reached = () => {};
    const open = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const original = storage.writeText.bind(storage);
    const spy = vi.spyOn(storage, 'writeText').mockImplementation(async (path, text) => {
      if (path.endsWith('/project.json')) {
        spy.mockImplementation(original);
        reached();
        await open;
        storage.failNextWrite(); // The write the rename is waiting for fails
      }

      return original(path, text);
    });

    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const field = screen.getByLabelText('Diagram name');

    await userEvent.clear(field);
    await userEvent.type(field, 'Overview{Enter}');
    await started;

    const request = close();

    await drain();
    expect(request.settled()).toBe(false);

    await act(async () => {
      release();
    });

    await screen.findByTestId('close-guard-dialog');
    expect(screen.getByTestId('close-guard-dialog').textContent).toBe(
      i18n.t('closing.operationDescription'),
    );
    expect(request.settled()).toBe(false);
    await userEvent.click(screen.getByTestId('close-guard-cancel'));

    await act(async () => {
      await request.done;
    });

    expect(request.request.preventDefault).toHaveBeenCalledTimes(1);
  });
});

describe('retry after the editor screen failed', () => {
  const ROOT = '/docs/singularity-system-design';

  beforeAll(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Autosave is off, so what is on the disk is only what the test saved on purpose. */
  async function openProjectOf(schemaNames: string[]) {
    const storage = await seed({ autosave: false });
    const created = await createProject(storage, { root: ROOT, name: 'Alpha' });

    if (!created.ok) {
      throw new Error('setup');
    }

    let project = created.value;

    for (const name of schemaNames) {
      const made = await createSchema({ adapter: storage, project }, name);

      if (!made.ok) {
        throw new Error('setup');
      }

      project = made.value.project;
    }

    render(<App platform={loader(makePlatform(storage))} />);
    await userEvent.click(await screen.findByTestId('project-row'));

    return { storage, dir: project.dir };
  }

  const schemaNames = () =>
    screen.getAllByTestId('schema-item').map((element) => element.textContent?.trim() ?? '');

  async function addServiceNode() {
    const palette = screen
      .getAllByTestId('palette-item')
      .find((element) => element.getAttribute('data-node-type') === 'service') as HTMLElement;

    palette.focus();
    await userEvent.keyboard('{Enter}');
  }

  async function saveNow() {
    await userEvent.click(screen.getByTestId('btn-save'));
    await waitFor(() =>
      expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('saved'),
    );
  }

  /** The sheet throws on its next render (the node is not saved), then the user presses "Try again". */
  async function crashAndRetry() {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sheet.crash = true;
    await addServiceNode();
    await screen.findByRole('alert');
    sheet.crash = false;
    await userEvent.click(screen.getByText('Try again'));
  }

  const manifestOf = async (storage: MemoryStorage, dir: string) => {
    const opened = await openProject(storage, dir);

    if (!opened.ok) {
      throw new Error('reopen');
    }

    return opened.value.manifest;
  };

  it('shows the schema created and saved before the failure, with its node', async () => {
    await openProjectOf([]);
    await userEvent.click(await screen.findByTestId('create-first-schema'));
    await screen.findByTestId('title-block');
    await addServiceNode();
    await saveNow();
    await crashAndRetry();
    await screen.findByTestId('title-block');
    expect(schemaNames()).toEqual(['Diagram 1']);
    expect(screen.queryByTestId('create-first-schema')).toBeNull();
    expect(screen.getByTestId('node-count').textContent).toBe('1 node');
  });

  it('keeps both schemas in project.json when another one is created after the retry', async () => {
    const { storage, dir } = await openProjectOf([]);

    await userEvent.click(await screen.findByTestId('create-first-schema'));
    await screen.findByTestId('title-block');
    await addServiceNode();
    await saveNow();
    await crashAndRetry();
    await screen.findByTestId('title-block');
    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('Second{Enter}');
    await waitFor(() => expect(schemaNames()).toHaveLength(2));
    const manifest = await manifestOf(storage, dir);

    expect(manifest.schemas.map((entry) => entry.name)).toEqual(['Diagram 1', 'Second']);
  });

  it('shows a rename and a deletion made before the failure', async () => {
    const { storage, dir } = await openProjectOf(['Alpha', 'Beta', 'Gamma']);

    await screen.findByTestId('title-block');
    const row = (name: string) =>
      screen
        .getAllByTestId('schema-item')
        .find((element) => element.textContent?.includes(name)) as HTMLElement;

    await userEvent.click(within(row('Alpha')).getByRole('button', { name: 'Rename' }));
    const field = screen.getByLabelText('Diagram name');

    await userEvent.clear(field);
    await userEvent.type(field, 'Overview{Enter}');
    await waitFor(() => expect(schemaNames()).toContain('Overview'));
    await userEvent.click(within(row('Beta')).getByRole('button', { name: 'Delete diagram' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(schemaNames()).toHaveLength(2));
    await crashAndRetry();
    await screen.findByTestId('title-block');
    expect(schemaNames()).toEqual(['Overview', 'Gamma']);
    expect((await manifestOf(storage, dir)).schemas.map((entry) => entry.name)).toEqual([
      'Overview',
      'Gamma',
    ]);
  });
});
