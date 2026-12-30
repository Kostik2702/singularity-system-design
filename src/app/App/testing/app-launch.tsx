import type { Platform, PlatformLoader } from '@/common/types/app/platform';
import type { Settings } from '@/common/types/storage/settings';
import { SETTINGS_PATH } from '@/features/app-context/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '@/storage/settings';
import type * as projects from '@/features/projects';
import { sheet } from '@/app/testing/failing-canvas';

export function loader(platform: Platform): PlatformLoader {
  return async () => platform;
}

export async function seed(settings: Partial<Settings>, storage = new MemoryStorage()) {
  await storage.mkdir('/config/app');
  await saveSettings(storage, SETTINGS_PATH, { ...DEFAULT_SETTINGS, ...settings });

  return storage;
}

export async function reread(storage: MemoryStorage) {
  return (await loadSettings(storage, SETTINGS_PATH)).settings;
}

/** The module of the projects whose screen has `Probe` beside it. */
export function probedProjects(original: typeof projects, Probe: () => null) {
  return {
    ...original,
    ProjectsScreen: (props: Parameters<typeof original.ProjectsScreen>[0]) => (
      <>
        <Probe />
        <original.ProjectsScreen {...props} />
      </>
    ),
  };
}

export function resetPage() {
  sheet.crash = false;
  document.documentElement.removeAttribute('data-theme');
}
