import { createContext, useContext } from 'react';
import type { StorageAdapter } from '../../storage/adapter';
import type { Settings, SettingsWarning } from '../../storage/settings';

export type SaveSettingsResult = { ok: true } | { ok: false; error: unknown };

export interface AppPlatform {
  kind: 'tauri' | 'web';
  /** Opens the native folder picker; null when the user cancels (always null in the browser). */
  pickDirectory(): Promise<string | null>;
  /** Tauri: Documents/singularity-system-design. Browser: /projects. */
  defaultProjectsRoot: string;
}

/** Built by src/app; screens only read it. */
export interface AppContextValue {
  storage: StorageAdapter;
  settings: Settings;
  /**
   * Applies theme and language at once, then saves. A failed write neither throws nor rolls the applied
   * values back: it comes back as `{ ok: false, error }` for the caller to show.
   */
  updateSettings(patch: Partial<Settings>): Promise<SaveSettingsResult>;
  /** `settings.projectsRoot`, or `platform.defaultProjectsRoot` when that is null. */
  projectsRoot: string;
  platform: AppPlatform;
  /** Opens the settings dialog (owned by src/app). Any screen may call it. */
  openSettings(): void;
  /** Problems found while loading the settings file (defaults were used for them). */
  settingsWarnings: SettingsWarning[];
}

export const AppContext = createContext<AppContextValue | null>(null);

export const AppContextProvider = AppContext.Provider;

export function useAppContext(): AppContextValue {
  const value = useContext(AppContext);
  if (value === null) throw new Error('useAppContext must be used inside AppContextProvider');
  return value;
}
