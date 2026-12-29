import { useCallback, useRef, useState } from 'react';
import type { SaveSettingsResult } from '../features/app-context';
import { detectLanguage, setLanguage } from '../i18n';
import { saveSettings } from '../storage/settings';
import type { Settings } from '../storage/settings';
import { applyTheme } from '../ui/theme';
import type { Platform } from './platform';

export interface SettingsStore {
  settings: Settings;
  /** Applies theme and language at once, then saves; a failed write comes back as `{ ok: false }`. */
  updateSettings(patch: Partial<Settings>): Promise<SaveSettingsResult>;
  /** The settings as of this moment, not as of the last render. */
  getLatest(): Settings;
  /** The last queued write as of this moment; it never rejects. */
  getSaveTail(): Promise<unknown>;
}

export function useSettingsStore(platform: Platform, initial: Settings): SettingsStore {
  const [settings, setSettings] = useState<Settings>(initial);
  const latest = useRef(settings);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());

  const updateSettings = useCallback(
    (patch: Partial<Settings>): Promise<SaveSettingsResult> => {
      const next = { ...latest.current, ...patch };

      latest.current = next;
      setSettings(next);

      if ('theme' in patch) {
        applyTheme(next.theme);
      }

      if ('language' in patch) {
        void setLanguage(next.language ?? detectLanguage());
      }

      // One write at a time, in order: an older state must not land after a newer one.
      const saved = saveQueue.current.then(async (): Promise<SaveSettingsResult> => {
        try {
          await saveSettings(platform.storage, platform.settingsPath, next);

          return { ok: true };
        } catch (error) {
          return { ok: false, error };
        }
      });

      saveQueue.current = saved;

      return saved;
    },
    [platform],
  );

  const getLatest = useCallback(() => latest.current, []);
  const getSaveTail = useCallback(() => saveQueue.current, []);

  return { settings, updateSettings, getLatest, getSaveTail };
}
