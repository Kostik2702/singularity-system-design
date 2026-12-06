import { afterEach, describe, expect, it } from 'vitest';
import { MemoryStorage } from '../storage/adapters/memory/memory-storage';
import { StorageError } from '../storage/errors';
import { DEFAULT_SETTINGS, saveSettings } from '../storage/settings';
import { boot } from './boot';
import type { Platform } from './platform';

const SETTINGS_DIR = '/config/app';
const SETTINGS_PATH = `${SETTINGS_DIR}/settings.json`;
const DEFAULT_ROOT = '/docs/singularity-system-design';

function makePlatform(storage: MemoryStorage): Platform {
  return {
    kind: 'tauri',
    storage,
    settingsPath: SETTINGS_PATH,
    defaultProjectsRoot: DEFAULT_ROOT,
    pickDirectory: async () => null,
  };
}

/** The storage fails `mkdir` for the listed folders, as a disk that refuses to create them would. */
class RefusingStorage extends MemoryStorage {
  constructor(private readonly refused: readonly string[]) {
    super();
  }

  override async mkdir(dir: string): Promise<void> {
    if (this.refused.includes(dir)) throw new StorageError('io', `Mkdir failed: ${dir}`);
    return super.mkdir(dir);
  }
}

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
});

describe('boot: projects folder on a first run', () => {
  it('creates the default projects folder when there are no settings', async () => {
    const storage = new MemoryStorage();
    expect(await storage.exists(DEFAULT_ROOT)).toBe(false);

    const result = await boot(async () => makePlatform(storage));

    expect(result.settings.projectsRoot).toBeNull();
    expect(await storage.exists(DEFAULT_ROOT)).toBe(true);
    expect(await storage.list('/docs')).toEqual([
      { name: 'singularity-system-design', kind: 'dir' },
    ]);
  });

  it('also creates the settings folder, as before', async () => {
    const storage = new MemoryStorage();
    await boot(async () => makePlatform(storage));
    expect(await storage.exists(SETTINGS_DIR)).toBe(true);
  });

  it('keeps what is already in an existing default projects folder', async () => {
    const storage = new MemoryStorage();
    await storage.mkdir(`${DEFAULT_ROOT}/p1`);
    await storage.writeText(`${DEFAULT_ROOT}/p1/project.json`, '{}');

    await boot(async () => makePlatform(storage));

    expect(await storage.readText(`${DEFAULT_ROOT}/p1/project.json`)).toBe('{}');
  });

  it('does not create the default folder when the settings name another projects folder', async () => {
    const storage = new MemoryStorage();
    await storage.mkdir(SETTINGS_DIR);
    await saveSettings(storage, SETTINGS_PATH, {
      ...DEFAULT_SETTINGS,
      projectsRoot: '/elsewhere/proj',
    });

    const result = await boot(async () => makePlatform(storage));

    expect(result.settings.projectsRoot).toBe('/elsewhere/proj');
    expect(await storage.exists(DEFAULT_ROOT)).toBe(false);
    expect(await storage.exists('/docs')).toBe(false);
    // The chosen folder is the user's business: boot does not create it either.
    expect(await storage.exists('/elsewhere/proj')).toBe(false);
  });

  it('does not reject when the default projects folder cannot be created', async () => {
    const storage = new RefusingStorage([DEFAULT_ROOT]);
    await storage.mkdir(SETTINGS_DIR);
    await saveSettings(storage, SETTINGS_PATH, { ...DEFAULT_SETTINGS, theme: 'light' });

    const result = await boot(async () => makePlatform(storage));

    expect(result.platform.defaultProjectsRoot).toBe(DEFAULT_ROOT);
    expect(result.settings.projectsRoot).toBeNull();
    expect(result.warnings).toEqual([]);
    expect(await storage.exists(DEFAULT_ROOT)).toBe(false);
    // The rest of the startup still ran.
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('still rejects when the settings folder cannot be created', async () => {
    const storage = new RefusingStorage([SETTINGS_DIR]);
    await expect(boot(async () => makePlatform(storage))).rejects.toBeInstanceOf(StorageError);
    expect(await storage.exists(DEFAULT_ROOT)).toBe(false);
  });
});
