import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloseRequestHandler, Platform } from '@/common/types/app/platform';
import type { AppContextValue } from '@/common/types/features/app-context/app-context';
import { useAppContext } from '@/features/app-context';
import { drainInAct, makePlatform, SETTINGS_PATH } from '@/features/app-context/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, loadSchema, openProject } from '@/storage/projects';
import { App } from '@/app/App';
import { loader, seed, reread, resetPage } from './testing/app-launch';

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

describe('closing the window with unsaved work', () => {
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

  async function openDirty(autosave: boolean) {
    const storage = await seed({ autosave });
    const created = await createProject(storage, { root: ROOT, name: 'Alpha' });

    if (!created.ok) {
      throw new Error('setup');
    }

    const made = await createSchema({ adapter: storage, project: created.value }, 'Main');

    if (!made.ok) {
      throw new Error('setup');
    }

    let handler: CloseRequestHandler | null = null;
    const unlisten = vi.fn();
    const platform: Platform = {
      ...makePlatform(storage),
      onCloseRequested: async (closeHandler) => {
        handler = closeHandler;

        return unlisten;
      },
    };

    render(<App platform={loader(platform)} />);
    await userEvent.click(await screen.findByTestId('project-row'));
    await screen.findByTestId('title-block');
    const palette = screen
      .getAllByTestId('palette-item')
      .find((element) => element.getAttribute('data-node-type') === 'service') as HTMLElement;

    palette.focus();
    await userEvent.keyboard('{Enter}');
    const close = async () => {
      const request = { preventDefault: vi.fn() };
      const done = handler!(request);

      return { request, done };
    };

    const savedNodes = async () => {
      const opened = await openProject(storage, created.value.dir);

      if (!opened.ok) {
        throw new Error('reopen');
      }

      const loaded = await loadSchema(storage, opened.value, made.value.schema.id);

      if (!loaded.ok) {
        throw new Error('reload');
      }

      return loaded.value.nodes.length;
    };

    return { close, savedNodes, unlisten };
  }

  it('autosave off: asks, "Save" writes the schema and lets the window close', async () => {
    const { close, savedNodes } = await openDirty(false);

    expect(await savedNodes()).toBe(0);
    const { request, done } = await close();

    expect(await screen.findByTestId('close-guard-dialog')).toBeTruthy();
    await userEvent.click(screen.getByTestId('close-guard-save'));
    await done;
    expect(request.preventDefault).not.toHaveBeenCalled();
    expect(await savedNodes()).toBe(1);
    await waitFor(() => expect(screen.queryByTestId('close-guard-dialog')).toBeNull());
  });

  it('autosave off: "Cancel" keeps the window and writes nothing', async () => {
    const { close, savedNodes } = await openDirty(false);
    const { request, done } = await close();

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-cancel'));
    await done;
    expect(request.preventDefault).toHaveBeenCalled();
    expect(await savedNodes()).toBe(0);
    await waitFor(() => expect(screen.queryByTestId('close-guard-dialog')).toBeNull());
  });

  it('autosave off: "Don\'t save" lets the window close and leaves the stored schema as it was', async () => {
    const { close, savedNodes } = await openDirty(false);
    const { request, done } = await close();

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-discard'));
    await done;
    expect(request.preventDefault).not.toHaveBeenCalled();
    expect(await savedNodes()).toBe(0);
    await waitFor(() => expect(screen.queryByTestId('close-guard-dialog')).toBeNull());
  });

  it('autosave on: writes without a question and lets the window close', async () => {
    const { close, savedNodes } = await openDirty(true);
    const { request, done } = await close();

    await done;
    expect(request.preventDefault).not.toHaveBeenCalled();
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(await savedNodes()).toBe(1);
  });

  it('after going back to the project list nothing is asked', async () => {
    const { close } = await openDirty(true);

    await userEvent.click(screen.getByRole('button', { name: /Alpha\s+Back to projects/ }));
    await screen.findByRole('heading', { name: 'Projects' });
    const { request, done } = await close();

    await done;
    expect(request.preventDefault).not.toHaveBeenCalled();
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
  });

  describe('in the browser (no window events)', () => {
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true });

      window.dispatchEvent(event);

      return event.defaultPrevented;
    };

    it('warns on beforeunload only while changes are unsaved, and stops after unmount', async () => {
      const storage = await seed({ autosave: false });
      const created = await createProject(storage, { root: ROOT, name: 'Alpha' });

      if (!created.ok) {
        throw new Error('setup');
      }

      const made = await createSchema({ adapter: storage, project: created.value }, 'Main');

      if (!made.ok) {
        throw new Error('setup');
      }

      const { unmount } = render(<App platform={loader(makePlatform(storage))} />);

      // The browser platform has no onCloseRequested
      await userEvent.click(await screen.findByTestId('project-row'));
      await screen.findByTestId('title-block');
      expect(unload()).toBe(false);
      const palette = screen
        .getAllByTestId('palette-item')
        .find((element) => element.getAttribute('data-node-type') === 'service') as HTMLElement;

      palette.focus();
      await userEvent.keyboard('{Enter}');
      expect(unload()).toBe(true);
      unmount();
      expect(unload()).toBe(false);
    });
  });
});

describe('closing the window waits for the settings write', () => {
  /** The project list with a window that reports its close requests; the settings write can be held. */
  async function openList(storage = new MemoryStorage()) {
    let handler: CloseRequestHandler | null = null;
    const platform: Platform = {
      ...makePlatform(storage),
      onCloseRequested: async (closeHandler) => {
        handler = closeHandler;

        return () => {};
      },
    };

    render(<App platform={loader(platform)} />);
    await screen.findByRole('heading', { name: 'Projects' });
    await waitFor(() => expect(handler).not.toBeNull());
    const close = () => {
      const request = { preventDefault: vi.fn() };
      let isSettled = false;
      const done = handler!(request).then(() => {
        isSettled = true;
      });

      return { request, done, settled: () => isSettled };
    };

    /** The next write of the settings file starts, reports it, and ends when `release()` is called. */
    const holdSettingsWrite = () => {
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
        if (path === SETTINGS_PATH) {
          spy.mockImplementation(original);
          reached();
          await open;
        }

        return original(path, text);
      });

      return { started, release };
    };

    const drain = drainInAct;

    return { storage, close, holdSettingsWrite, drain };
  }

  it('right after a setting changed: the close waits for its write, and the file holds the new value', async () => {
    const { storage, close, holdSettingsWrite, drain } = await openList();
    const write = holdSettingsWrite();
    let saved!: Promise<unknown>;

    act(() => {
      saved = captured!.updateSettings({ theme: 'light' });
    });

    await write.started;
    const request = close();

    await drain();
    expect(request.settled()).toBe(false);
    expect(request.request.preventDefault).not.toHaveBeenCalled();
    expect((await reread(storage)).theme).toBe('dark');

    await act(async () => {
      write.release();
      await request.done;
    });

    await saved;
    expect(request.request.preventDefault).not.toHaveBeenCalled();
    expect((await reread(storage)).theme).toBe('light');
  });

  it('several quick changes: the close waits for the last one', async () => {
    const { storage, close, holdSettingsWrite, drain } = await openList();
    const write = holdSettingsWrite();

    act(() => {
      void captured!.updateSettings({ theme: 'light' });
      void captured!.updateSettings({ autosave: false });
    });

    await write.started;
    const request = close();

    await drain();
    expect(request.settled()).toBe(false);

    await act(async () => {
      write.release();
      await request.done;
    });

    expect(await reread(storage)).toMatchObject({ theme: 'light', autosave: false });
  });

  it('a write queued while the close is already waiting is waited for too', async () => {
    const { storage, close, drain } = await openList();
    // Every write of the settings file stops at a gate of its own
    const gates: Array<() => void> = [];
    const original = storage.writeText.bind(storage);

    vi.spyOn(storage, 'writeText').mockImplementation(async (path, text) => {
      if (path === SETTINGS_PATH) {
        await new Promise<void>((resolve) => gates.push(resolve));
      }

      return original(path, text);
    });

    act(() => {
      void captured!.updateSettings({ theme: 'light' });
    });

    await waitFor(() => expect(gates).toHaveLength(1));
    const request = close();

    await drain();
    expect(request.settled()).toBe(false);

    // The window is already waiting when the next write is queued
    act(() => {
      void captured!.updateSettings({ autosave: false });
    });

    await act(async () => {
      gates[0]!();
    });

    await waitFor(() => expect(gates).toHaveLength(2));
    await drain();
    expect(request.settled()).toBe(false);
    expect((await reread(storage)).autosave).toBe(true);

    await act(async () => {
      gates[1]!();
      await request.done;
    });

    expect(request.request.preventDefault).not.toHaveBeenCalled();
    expect(await reread(storage)).toMatchObject({ theme: 'light', autosave: false });
    vi.restoreAllMocks();
  });

  it('a failed settings write does not hold the window back', async () => {
    const { storage, close, drain } = await openList();

    storage.failNextWrite();
    let result: { ok: boolean } | undefined;

    await act(async () => {
      result = await captured!.updateSettings({ theme: 'light' });
    });

    expect(result?.ok).toBe(false);
    const request = close();

    await drain();
    expect(request.settled()).toBe(true);
    expect(request.request.preventDefault).not.toHaveBeenCalled();
  });

  it('nothing queued and nothing unsaved: the window closes at once, with no question and no write', async () => {
    const { storage, close, drain } = await openList();
    const write = vi.spyOn(storage, 'writeText');
    const request = close();

    await drain();
    expect(request.settled()).toBe(true);
    expect(request.request.preventDefault).not.toHaveBeenCalled();
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });
});

describe('closing the window during a rename of a schema', () => {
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

  async function seedAlphaWithMain() {
    const storage = await seed({ autosave: false });
    const created = await createProject(storage, { root: ROOT, name: 'Alpha' });

    if (!created.ok) {
      throw new Error('setup');
    }

    const made = await createSchema({ adapter: storage, project: created.value }, 'Main');

    if (!made.ok) {
      throw new Error('setup');
    }

    return { storage, dir: created.value.dir, schemaId: made.value.schema.id };
  }

  async function openAlphaScreen(storage: MemoryStorage) {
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

    return handler!;
  }

  // The rename writes the schema file first, then project.json: hold the second write
  function holdManifestWrite(storage: MemoryStorage) {
    let release = () => {};
    let reached = () => {};
    const gate = new Promise<void>((resolve) => {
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
        await gate;
      }

      return original(path, text);
    });

    return { started, release: () => release() };
  }

  async function readNames(storage: MemoryStorage, dir: string, schemaId: string) {
    const opened = await openProject(storage, dir);

    if (!opened.ok) {
      throw new Error('reopen');
    }

    const loaded = await loadSchema(storage, opened.value, schemaId);

    if (!loaded.ok) {
      throw new Error('reload');
    }

    return {
      listed: opened.value.manifest.schemas.map((entry) => entry.name),
      own: loaded.value.name,
    };
  }

  it('waits for the write of project.json, and the rename on disk is whole', async () => {
    const { storage, dir, schemaId } = await seedAlphaWithMain();
    const handler = await openAlphaScreen(storage);
    const { started, release } = holdManifestWrite(storage);

    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const field = screen.getByLabelText('Diagram name');

    await userEvent.clear(field);
    await userEvent.type(field, 'Overview{Enter}');
    await started;

    const request = { preventDefault: vi.fn() };
    let isSettled = false;
    const done = handler(request).then(() => {
      isSettled = true;
    });

    await drainInAct();

    expect(isSettled).toBe(false);
    expect(request.preventDefault).not.toHaveBeenCalled();
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();

    await act(async () => {
      release();
      await done;
    });

    expect(request.preventDefault).not.toHaveBeenCalled();
    const names = await readNames(storage, dir, schemaId);

    expect(names).toEqual({ listed: ['Overview'], own: 'Overview' });
  });
});
