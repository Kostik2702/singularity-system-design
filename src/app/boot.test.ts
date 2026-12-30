import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECTS_ROOT as DEFAULT_ROOT,
  makePlatform,
  SETTINGS_DIR,
  SETTINGS_PATH,
} from '@/features/app-context/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { StorageError } from '@/storage/errors';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { boot } from './boot';

/** The storage fails `mkdir` for the listed folders, as a disk that refuses to create them would. */
function refusing(refused: readonly string[]) {
  const storage = new ScriptedStorage(new MemoryStorage());

  storage.failOn('mkdir', { match: (dir) => refused.includes(dir), times: Infinity });

  return storage;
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
    const storage = refusing([DEFAULT_ROOT]);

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
    const storage = refusing([SETTINGS_DIR]);

    await expect(boot(async () => makePlatform(storage))).rejects.toBeInstanceOf(StorageError);
    expect(await storage.exists(DEFAULT_ROOT)).toBe(false);
  });
});
