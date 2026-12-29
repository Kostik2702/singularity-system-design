import type { PersistableStore } from './persistable-store';
import type { CloseResult } from './persistence';
import type { PersistenceStatus } from './persistence-status';
import type { PartsWriter } from './persistence-writer';
import type { SaveScheduler } from './scheduler';

/** What the status of a persistence and the end of a saving are told from. */
export interface SaveStatusContext {
  readonly writer: PartsWriter;
  status: PersistenceStatus;
  listeners: Set<() => void>;
  endListeners: Set<() => void>;
  // the running calls of `save` / `flush` / `close`: each may start one more cycle after a write ends
  settling: Set<Promise<void>>;
  watchingEnd: boolean;
}

export interface PersistenceContext extends SaveStatusContext {
  readonly store: PersistableStore;
  readonly scheduler: SaveScheduler;
  /** `PersistenceOptions.getAutosave`: read at the moment of every decision. */
  readonly getAutosave: () => boolean;
  /** Asks `PersistenceOptions.gone` anew at every call. */
  readonly gone: () => boolean | undefined;
  holds: number;
  /** Drops the store subscription. */
  unsubscribe: () => void;
  /** The result of the one `close` of the session; null until it is called. */
  closing: Promise<CloseResult> | null;
}
