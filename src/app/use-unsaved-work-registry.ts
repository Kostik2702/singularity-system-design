import { useCallback, useRef, useState } from 'react';
import type { UnsavedWork } from '../features/app-context';

export interface UnsavedWorkRegistry {
  /** A screen registers its unsaved work; `null` when the screen has gone. */
  setUnsavedWork(work: UnsavedWork | null): void;
  /** The work of the open screen as of this moment. */
  getWork(): UnsavedWork | null;
  /** The final writes of the screens that have gone: the window waits for them. They never reject. */
  getDeparting(): ReadonlySet<Promise<void>>;
  /** A screen went away with its last changes unwritten; it outlives the screen that could show it. */
  leftover: { error: Error } | null;
  dismissLeftover(): void;
}

export function useUnsavedWorkRegistry(): UnsavedWorkRegistry {
  const unsavedWork = useRef<UnsavedWork | null>(null);
  const departing = useRef(new Set<Promise<void>>());
  const [leftover, setLeftover] = useState<{ error: Error } | null>(null);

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

      setLeftover({ error: gone.failure?.()?.error ?? error });
    })();

    departing.current.add(final);
    void final.finally(() => departing.current.delete(final));
  }, []);

  const getWork = useCallback(() => unsavedWork.current, []);
  const getDeparting = useCallback(() => departing.current, []);
  const dismissLeftover = useCallback(() => setLeftover(null), []);

  return { setUnsavedWork, getWork, getDeparting, leftover, dismissLeftover };
}
