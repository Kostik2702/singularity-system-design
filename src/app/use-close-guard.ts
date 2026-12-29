import { useEffect, useMemo } from 'react';
import type { CloseGuard } from '../common/types/app/close-guard';
import type { Platform } from '../common/types/app/platform';
import type { SettingsStore } from '../common/types/app/settings-store';
import type { UnsavedWorkRegistry } from '../common/types/app/unsaved-work-registry';
import { DOM_EVENT } from '../common/constants/shared/dom-event';
import { createCloseGuard } from './close-guard';

/**
 * Creates the close guard and hooks it to the window: Tauri's close request, or `beforeunload` in the
 * browser.
 */
export function useCloseGuard(
  platform: Platform,
  { getWork, getDeparting }: Pick<UnsavedWorkRegistry, 'getWork' | 'getDeparting'>,
  { getLatest, getSaveTail }: Pick<SettingsStore, 'getLatest' | 'getSaveTail'>,
): CloseGuard {
  const guard = useMemo(
    // The getters read the refs at the moment of the request, not at the last render.
    () =>
      createCloseGuard({
        getWork,
        getAutosave: () => getLatest().autosave,
        whenIdle: async () => {
          // A write queued while this one runs is waited for too. The tail never rejects (see `updateSettings`).
          for (;;) {
            const last = getSaveTail();

            await Promise.all([last, ...getDeparting()]);

            if (last === getSaveTail() && getDeparting().size === 0) {
              return;
            }
          }
        },
      }),
    [getWork, getDeparting, getLatest, getSaveTail],
  );

  useEffect(() => {
    if (platform.onCloseRequested === undefined) {
      window.addEventListener(DOM_EVENT.beforeunload, guard.onBeforeUnload);

      return () => window.removeEventListener(DOM_EVENT.beforeunload, guard.onBeforeUnload);
    }

    const unlisten = platform.onCloseRequested(guard.onCloseRequest, guard.onCloseFailed);

    unlisten.catch((error: unknown) => console.error('Close guard is not registered', error));

    return () => {
      void unlisten.then(
        (off) => off(),
        () => {},
      );
    };
  }, [platform, guard]);

  return guard;
}
