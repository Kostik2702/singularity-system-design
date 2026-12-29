import type { Settings, SettingsWarning } from '@/common/types/storage/settings';
import type { Platform } from './platform';

export interface BootResult {
  platform: Platform;
  settings: Settings;
  warnings: SettingsWarning[];
}
