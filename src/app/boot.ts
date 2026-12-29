import { applyTheme } from '../ui/theme';
import { detectLanguage, setLanguage, STARTUP_LIMIT_MS } from '../i18n';
import { loadSettings } from '../storage/settings';
import type { Settings, SettingsWarning } from '../storage/settings';
import type { Platform, PlatformLoader } from './platform';

export interface BootResult {
  platform: Platform;
  settings: Settings;
  warnings: SettingsWarning[];
}

function parentDir(path: string): string {
  const index = path.lastIndexOf('/');

  return index <= 0 ? '' : path.slice(0, index);
}

/**
 * First run: the projects folder does not exist yet and only `createProject` would make it. A failure is
 * not fatal: the projects screen reports a folder it cannot read, and the user can pick another one.
 */
async function ensureDefaultProjectsRoot(platform: Platform): Promise<void> {
  try {
    await platform.storage.mkdir(platform.defaultProjectsRoot);
  } catch {
    // Swallowed on purpose, see above.
  }
}

/**
 * Picks the platform, reads the settings and applies theme and language. Rejects when the storage is
 * unusable; a bad settings FILE does not reject (defaults and warnings come back instead).
 */
export async function boot(load: PlatformLoader): Promise<BootResult> {
  const platform = await load();
  // saveSettings does not create folders: the config folder may not exist on a first run.
  const dir = parentDir(platform.settingsPath);

  if (dir !== '') {
    await platform.storage.mkdir(dir);
  }

  const { settings, warnings } = await loadSettings(platform.storage, platform.settingsPath);

  if (settings.projectsRoot === null) {
    await ensureDefaultProjectsRoot(platform);
  }

  applyTheme(settings.theme);
  await setLanguage(settings.language ?? detectLanguage(), STARTUP_LIMIT_MS);

  return { platform, settings, warnings };
}
