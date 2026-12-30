import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlatformLoader } from '@/common/types/app/platform';
import type { AppContextValue } from '@/common/types/features/app-context/app-context';
import { useAppContext } from '@/features/app-context';
import { makePlatform, SETTINGS_PATH } from '@/features/app-context/test-support';
import { i18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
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
