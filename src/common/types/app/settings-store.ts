import type { SaveSettingsResult } from '@/common/types/features/app-context/app-context';
import type { Settings } from '@/common/types/storage/settings';

export interface SettingsStore {
  settings: Settings;
  /** Applies theme and language at once, then saves; a failed write comes back as `{ ok: false }`. */
  updateSettings(patch: Partial<Settings>): Promise<SaveSettingsResult>;
  /** The settings as of this moment, not as of the last render. */
  getLatest(): Settings;
  /** The last queued write as of this moment; it never rejects. */
  getSaveTail(): Promise<unknown>;
}
