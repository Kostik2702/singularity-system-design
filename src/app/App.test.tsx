import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppContext } from '../features/app-context';
import type { AppContextValue } from '../features/app-context';
import { i18n } from '../i18n';
import { MemoryStorage } from '../storage/adapters/memory/memory-storage';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../storage/settings';
import type { Settings } from '../storage/settings';
import { App } from './App';
import type { Platform, PlatformLoader } from './platform';

const SETTINGS_PATH = '/config/app/settings.json';

function makePlatform(storage = new MemoryStorage(), pick: string | null = null): Platform {
  return {
    kind: 'tauri',
    storage,
    settingsPath: SETTINGS_PATH,
    defaultProjectsRoot: '/docs/singularity-system-design',
    pickDirectory: async () => pick,
  };
}

const loader =
  (platform: Platform): PlatformLoader =>
  async () =>
    platform;

let captured: AppContextValue | null = null;
function Capture() {
  const value = useAppContext();
  useEffect(() => {
    captured = value;
  });
  return null;
}

// Renders the app with a context probe next to the screens; the probe lives inside the provider
// because it is the placeholder ProjectsScreen's neighbour: we reach the value through a screen.
vi.mock('../features/projects', async (importOriginal) => {
  const original = await importOriginal<typeof import('../features/projects')>();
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

beforeEach(() => {
  captured = null;
  document.documentElement.removeAttribute('data-theme');
});
afterEach(cleanup);

async function seed(settings: Partial<Settings>, storage = new MemoryStorage()) {
  await storage.mkdir('/config/app');
  await saveSettings(storage, SETTINGS_PATH, { ...DEFAULT_SETTINGS, ...settings });
  return storage;
}

const reread = async (storage: MemoryStorage) =>
  (await loadSettings(storage, SETTINGS_PATH)).settings;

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
    expect(captured?.settingsWarnings.map((w) => w.code)).toEqual(['invalid_json']);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(await storage.readText(SETTINGS_PATH)).toBe('{ not json');
  });

  it('shows a message and a retry that works when the storage is unavailable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail = true;
    const platform: PlatformLoader = async () => {
      if (fail) throw new Error('disk gone');
      return makePlatform();
    };
    render(<App platform={platform} />);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong');
    fail = false;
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
  it('goes list -> editor -> back', async () => {
    render(<App platform={loader(makePlatform())} />);
    await userEvent.click(await screen.findByText('New project'));
    expect(await screen.findByRole('heading', { name: 'Placeholder' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Projects' })).toBeNull();
    await userEvent.click(screen.getByText('Back to projects'));
    expect(await screen.findByRole('heading', { name: 'Projects' })).toBeTruthy();
  });

  it('opens and closes the settings dialog from the project list', async () => {
    render(<App platform={loader(makePlatform())} />);
    await userEvent.click(await screen.findByText('Settings'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    await userEvent.click(screen.getByText('Done'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens and closes the settings dialog from the editor', async () => {
    render(<App platform={loader(makePlatform())} />);
    await userEvent.click(await screen.findByText('New project'));
    await screen.findByRole('heading', { name: 'Placeholder' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByText('Settings'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    await userEvent.click(screen.getByText('Done'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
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
