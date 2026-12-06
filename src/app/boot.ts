import { applyTheme } from '../ui/theme';
import { initI18n } from '../i18n';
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
 * Picks the platform, reads the settings and applies theme and language. Rejects when the storage is
 * unusable; a bad settings FILE does not reject (defaults and warnings come back instead).
 */
export async function boot(load: PlatformLoader): Promise<BootResult> {
  const platform = await load();
  // saveSettings does not create folders: the config folder may not exist on a first run.
  const dir = parentDir(platform.settingsPath);
  if (dir !== '') await platform.storage.mkdir(dir);
  const { settings, warnings } = await loadSettings(platform.storage, platform.settingsPath);
  applyTheme(settings.theme);
  initI18n(settings.language);
  return { platform, settings, warnings };
}
