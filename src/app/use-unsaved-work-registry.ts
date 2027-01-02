import { useCallback, useRef, useState } from 'react';
import type { UnsavedWorkRegistry, LeftoverWork } from '@/common/types/app/unsaved-work-registry';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';

export function useUnsavedWorkRegistry(): UnsavedWorkRegistry {
  const unsavedWork = useRef<UnsavedWork | null>(null);
  const departing = useRef(new Set<Promise<void>>());
  const [leftover, setLeftover] = useState<LeftoverWork | null>(null);

  const setUnsavedWork = useCallback((work: UnsavedWork | null) => {
    const gone = unsavedWork.current;

    unsavedWork.current = work;

    if (work !== null || gone === null) {
      return;
    }

    // The screen is unmounting and its final write is already under way: wait for it here, and
    // report a failure afterwards (the screen that could show it no longer exists). Unsaved changes
    // without a failed write (autosave off, a crashed screen) are not this dialog's business.
    const final = (async () => {
      await gone.flush();
      const error = gone.lastError();

      if (unsavedWork.current === gone || error === null || !gone.hasUnsavedChanges()) {
        return;
      }

      const left: LeftoverWork = { error: gone.failure?.()?.error ?? error };
      // After `hasUnsavedChanges()`, which commits the drafts
      const windowOnlyPart = gone.windowOnlyPart?.();

      if (windowOnlyPart) {
        left.windowOnlyPart = windowOnlyPart;
      }

      setLeftover(left);
    })();

    departing.current.add(final);
    void final.finally(() => departing.current.delete(final));
  }, []);

  const getWork = useCallback(() => unsavedWork.current, []);
  const getDeparting = useCallback(() => departing.current, []);
  const dismissLeftover = useCallback(() => setLeftover(null), []);

  return { setUnsavedWork, getWork, getDeparting, leftover, dismissLeftover };
}
