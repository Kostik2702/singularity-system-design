import type { PersistableStore } from './persistable-store';
import type { CloseResult } from './persistence';
import type { PersistenceStatus } from './persistence-status';
import type { PartsWriter } from './persistence-writer';
import type { SaveScheduler } from './scheduler';

export interface SaveStatusContext {
  readonly writer: PartsWriter;
  status: PersistenceStatus;
  listeners: Set<() => void>;
  endListeners: Set<() => void>;
  // The running calls of `save` / `flush` / `close`: each may start one more cycle after a write ends
  settling: Set<Promise<void>>;
  isWatchingEnd: boolean;
}

export interface PersistenceContext extends SaveStatusContext {
  readonly store: PersistableStore;
  readonly scheduler: SaveScheduler;
  /** `PersistenceOptions.isAutosaveOn`: read at the moment of every decision. */
  readonly isAutosaveOn: () => boolean;
  /** Asks `PersistenceOptions.isGone` anew at every call. */
  readonly isGone: () => boolean | undefined;
  holds: number;
  unsubscribe: () => void;
  /** The result of the one `close` of the session; null until it is called. */
  closing: Promise<CloseResult> | null;
}
