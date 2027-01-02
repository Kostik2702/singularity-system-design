import type { WindowOnlyPart } from '@/common/types/editor/window-only-part';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';

export interface UnsavedWorkRegistry {
  /** A screen registers its unsaved work; `null` when the screen has gone. */
  setUnsavedWork(work: UnsavedWork | null): void;
  /** The work of the open screen as of this moment. */
  getWork(): UnsavedWork | null;
  /** The final writes of the screens that have gone: the window waits for them. They never reject. */
  getDeparting(): ReadonlySet<Promise<void>>;
  /** A screen went away with its last changes unwritten; it outlives the screen that could show it. */
  leftover: LeftoverWork | null;
  dismissLeftover(): void;
}

export interface LeftoverWork {
  error: Error;
  windowOnlyPart?: WindowOnlyPart;
}
