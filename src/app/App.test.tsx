import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloseRequestHandler, Platform, PlatformLoader } from '@/common/types/app/platform';
import type { CanvasProps } from '@/common/types/canvas/canvas';
import type { AppContextValue } from '@/common/types/features/app-context/app-context';
import type { Settings } from '@/common/types/storage/settings';
import { useAppContext } from '@/features/app-context';
import { drainInAct, makePlatform, SETTINGS_PATH } from '@/features/app-context/test-support';
import { i18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, loadSchema, openProject } from '@/storage/projects';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '@/storage/settings';
import { App } from './App';

function loader(platform: Platform): PlatformLoader {
  return async () => platform;
}

let captured: AppContextValue | null = null;

function Capture() {
  const value = useAppContext();

  useEffect(() => {
    captured = value;
  });

  return null;
}

// The probe stands next to the screens, inside the provider, to reach the context value.
vi.mock('@/features/projects', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/features/projects')>();

  return {
    ...original,
    ProjectsScreen: (props: Parameters<typeof original.ProjectsScreen>[0]) => (
      <>
        <Capture />
        <original.ProjectsScreen {...props} />
      </>
    ),
  };
});

// The sheet of the open schema fails on demand: the error screen of the app is what the retry tests need.
const sheet = { crash: false };

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  return {
    ...original,
    Canvas: (props: CanvasProps) => {
      if (sheet.crash) {
        throw new Error('sheet crashed');
      }

      return <original.Canvas {...props} />;
    },
  };
});

beforeEach(() => {
  captured = null;
  sheet.crash = false;
  document.documentElement.removeAttribute('data-theme');
});

afterEach(cleanup);

async function seed(settings: Partial<Settings>, storage = new MemoryStorage()) {
  await storage.mkdir('/config/app');
  await saveSettings(storage, SETTINGS_PATH, { ...DEFAULT_SETTINGS, ...settings });

  return storage;
}

async function reread(storage: MemoryStorage) {
  return (await loadSettings(storage, SETTINGS_PATH)).settings;
}

describe('App startup', () => {
  it('shows the loading text first, then the project list', async () => {
    render(<App platform={loader(makePlatform())} />);
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Projects' })).toBeTruthy();
  });

  it('applies the theme and language from the settings file', async () => {
    const storage = await seed({ theme: 'light', language: 'ru' });

    render(<App platform={loader(makePlatform(storage))} />);
    expect(await screen.findByRole('heading', { name: 'Проекты' })).toBeTruthy();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(i18n.language).toBe('ru');
  });

  it('starts with defaults when the settings file is missing or damaged, without writing', async () => {
    const storage = new MemoryStorage();

    await storage.mkdir('/config/app');
    await storage.writeText(SETTINGS_PATH, '{ not json');
    render(<App platform={loader(makePlatform(storage))} />);
    await screen.findByRole('heading', { name: 'Projects' });
    expect(captured?.settingsWarnings.map((warning) => warning.code)).toEqual(['invalid_json']);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(await storage.readText(SETTINGS_PATH)).toBe('{ not json');
  });

  it('shows a message and a retry that works when the storage is unavailable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldFail = true;
    const platform: PlatformLoader = async () => {
      if (shouldFail) {
        throw new Error('disk gone');
      }

      return makePlatform();
    };

    render(<App platform={platform} />);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong');
    shouldFail = false;
    await userEvent.click(screen.getByText('Try again'));
    expect(await screen.findByRole('heading', { name: 'Projects' })).toBeTruthy();
    vi.restoreAllMocks();
  });

  it('fails visibly when the settings folder cannot be created', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const storage = new MemoryStorage();

    storage.mkdir = async () => {
      throw new Error('read-only');
    };

    render(<App platform={loader(makePlatform(storage))} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    vi.restoreAllMocks();
  });
});

describe('navigation', () => {
  const DEFAULT_ROOT = '/docs/singularity-system-design';

  // The real editor mounts React Flow and Radix poppers; jsdom has no ResizeObserver.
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

  async function openSettingsAndClose() {
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });

    expect(within(dialog).getByTestId('settings-projects-folder').textContent).toBe(DEFAULT_ROOT);
    expect(
      within(within(dialog).getByTestId('settings-theme'))
        .getByRole('radio', { name: 'Dark' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    await userEvent.click(screen.getByText('Done'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }

  it('goes list -> editor of that project -> back', async () => {
    render(<App platform={loader(makePlatform())} />);
    await userEvent.click(await screen.findByTestId('create-project'));
    await userEvent.type(screen.getByLabelText('Project name'), 'Alpha');
    await userEvent.keyboard('{Enter}');
    // A created project opens at once, with no click on its row.
    expect((await screen.findByTestId('editor-no-sheet')).getAttribute('data-kind')).toBe('empty');
    expect(screen.queryByRole('heading', { name: 'Projects' })).toBeNull();
    expect(screen.queryByTestId('project-row')).toBeNull();
    // A sheet makes the top bar show the project name: it is the editor of THIS project.
    await userEvent.click(screen.getByTestId('create-first-schema'));
    const back = await screen.findByRole('button', { name: /Alpha\s+Back to projects/ });

    expect(screen.getByTestId('title-block')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Projects' })).toBeNull();
    await userEvent.click(back);
    expect(await screen.findByRole('heading', { name: 'Projects' })).toBeTruthy();
    expect(screen.queryByTestId('title-block')).toBeNull();
    expect((await screen.findByTestId('project-row')).textContent).toContain('Alpha');
  });

  it('opens and closes the settings dialog from the project list', async () => {
    render(<App platform={loader(makePlatform())} />);
    await screen.findByRole('heading', { name: 'Projects' });
    await openSettingsAndClose();
  });

  it('opens and closes the settings dialog after returning from the editor to the list', async () => {
    const storage = new MemoryStorage();
    const created = await createProject(storage, { root: DEFAULT_ROOT, name: 'Beta' });

    expect(created.ok).toBe(true);
    render(<App platform={loader(makePlatform(storage))} />);
    await userEvent.click(await screen.findByTestId('project-row'));
    await userEvent.click(await screen.findByRole('button', { name: 'Back to projects' }));
    expect(await screen.findByRole('heading', { name: 'Projects' })).toBeTruthy();
    expect(screen.queryByTestId('editor-no-sheet')).toBeNull();
    await openSettingsAndClose();
  });
});

describe('settings dialog wired through the app', () => {
  // The same jsdom gaps as in the settings dialog tests: Radix Select and the editor need them.
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();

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

  async function startAndOpen(storage: MemoryStorage) {
    render(<App platform={loader(makePlatform(storage))} />);
    await screen.findByRole('heading', { name: /Projects|Проекты/ });
    await userEvent.click(screen.getByRole('button', { name: /Settings|Настройки/ }));

    return screen.findByRole('dialog', { name: /Settings|Настройки/ });
  }

  it('choosing a theme repaints the app at once and the settings file holds it', async () => {
    const storage = new MemoryStorage();
    const dialog = await startAndOpen(storage);

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Light' }));
    await waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('light'));
    expect(within(dialog).getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    await waitFor(async () => expect((await reread(storage)).theme).toBe('light'));
    expect(within(dialog).queryByTestId('settings-error')).toBeNull();
  });

  it('choosing a language relabels the window and the screen behind it, and the file holds it', async () => {
    const storage = new MemoryStorage();
    const dialog = await startAndOpen(storage);

    await userEvent.click(within(dialog).getByTestId('settings-language'));
    await userEvent.click(await screen.findByRole('option', { name: 'Русский' }));
    expect(await screen.findByRole('dialog', { name: 'Настройки' })).toBeTruthy();
    expect(screen.getByText('Проекты', { selector: 'h1,h2' })).toBeTruthy();
    await waitFor(async () => expect((await reread(storage)).language).toBe('ru'));
  });

  it('a failed write shows the error in the window; the chosen theme stays applied, the file keeps the old one', async () => {
    const storage = new MemoryStorage();
    const dialog = await startAndOpen(storage);

    storage.failNextWrite();
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Light' }));
    expect((await within(dialog).findByTestId('settings-error')).textContent).toBe(
      'Could not save the settings.',
    );
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(within(dialog).getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect((await reread(storage)).theme).toBe('dark');
  });

  it.each([
    ['Done', async () => userEvent.click(screen.getByText('Done'))],
    ['Escape', async () => userEvent.keyboard('{Escape}')],
  ])('closing with %s writes nothing to the settings file', async (_name, close) => {
    const storage = await seed({ theme: 'light', autosave: false });
    const before = await storage.readText(SETTINGS_PATH);
    const write = vi.spyOn(storage, 'writeText');

    await startAndOpen(storage);
    await close();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(write).not.toHaveBeenCalled();
    expect(await storage.readText(SETTINGS_PATH)).toBe(before);
    expect(await reread(storage)).toMatchObject({ theme: 'light', autosave: false });
    write.mockRestore();
  });

  it('closing the window returns the focus to the button that opened it', async () => {
    const storage = new MemoryStorage();

    render(<App platform={loader(makePlatform(storage))} />);
    await screen.findByRole('heading', { name: 'Projects' });
    const button = screen.getByRole('button', { name: 'Settings' });

    await userEvent.click(button);
    await screen.findByRole('dialog', { name: 'Settings' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(button);
  });
});

describe('context', () => {
  it('resolves projectsRoot from the setting or the platform default', async () => {
    const storage = await seed({ projectsRoot: '/mine' });
    const { unmount } = render(<App platform={loader(makePlatform(storage))} />);

    await screen.findByRole('heading', { name: 'Projects' });
    expect(captured?.projectsRoot).toBe('/mine');
    unmount();
    render(<App platform={loader(makePlatform())} />);
    await screen.findByRole('heading', { name: 'Projects' });
    expect(captured?.projectsRoot).toBe('/docs/singularity-system-design');
    expect(captured?.platform.defaultProjectsRoot).toBe('/docs/singularity-system-design');
  });

  it('updateSettings applies theme and language at once and the file holds the new values', async () => {
    const storage = new MemoryStorage();

    render(<App platform={loader(makePlatform(storage))} />);
    await screen.findByRole('heading', { name: 'Projects' });
    // The config folder did not exist before the start: startup created it.
    const result = await captured!.updateSettings({
      theme: 'light',
      language: 'uk',
      autosave: false,
      projectsRoot: '/elsewhere',
    });

    expect(result).toEqual({ ok: true });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(i18n.language).toBe('uk');
    expect(await reread(storage)).toMatchObject({
      theme: 'light',
      language: 'uk',
      autosave: false,
      projectsRoot: '/elsewhere',
    });
    await waitFor(() => expect(captured?.projectsRoot).toBe('/elsewhere'));
    expect(captured?.settings.theme).toBe('light');
  });

  it('a failed write is returned, does not roll back and does not crash', async () => {
    const storage = new MemoryStorage();

    render(<App platform={loader(makePlatform(storage))} />);
    await screen.findByRole('heading', { name: 'Projects' });
    storage.failNextWrite();
    const result = await captured!.updateSettings({ theme: 'light' });

    expect(result.ok).toBe(false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(screen.getByRole('heading', { name: 'Projects' })).toBeTruthy();
    expect((await reread(storage)).theme).toBe('dark');
  });

  it('keeps the last of several quick updates in the file', async () => {
    const storage = new MemoryStorage({ delayMs: 1 });

    render(<App platform={loader(makePlatform(storage))} />);
    await screen.findByRole('heading', { name: 'Projects' });
    const first = captured!.updateSettings({ theme: 'light' });
    const second = captured!.updateSettings({ autosave: false });

    await Promise.all([first, second]);
    expect(await reread(storage)).toMatchObject({ theme: 'light', autosave: false });
  });
});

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

      // the browser platform has no onCloseRequested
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
    // every write of the settings file stops at a gate of its own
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

    // the window is already waiting when the next write is queued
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

  // the rename writes the schema file first, then project.json: hold the second write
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
    // the rename writes the schema file first, then project.json: hold the second write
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
        storage.failNextWrite(); // the write the rename is waiting for fails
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
