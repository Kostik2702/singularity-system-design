import { useCallback, useRef, useState } from 'react';
import type { Platform } from '../common/types/app/platform';
import type { SettingsStore } from '../common/types/app/settings-store';
import type { SaveSettingsResult } from '../common/types/features/app-context/app-context';
import type { Settings } from '../common/types/storage/settings';
import { detectLanguage, setLanguage } from '../i18n';
import { saveSettings } from '../storage/settings';
import { applyTheme } from '../ui/theme';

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
