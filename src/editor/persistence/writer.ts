import type { SchemaFile } from '../../model';
import type { PersistableStore } from './persistable-store';

export interface WriterOptions {
  store: PersistableStore;
  /** Writes one schema. Never called concurrently with itself: `start` is called only while idle. */
  save: (schema: SchemaFile) => Promise<unknown>;
}

/** Writes the store's schema and records the outcome in the store; knows nothing of timers. */
export interface Writer {
  /** Resolves to whether the running write succeeded; never rejects. Null when idle. */
  readonly inFlight: Promise<boolean> | null;
  /** The error of the last failed write; null after a successful write. */
  readonly lastError: Error | null;
  /**
   * The store looks clean or moved on although the disk holds another state: a write that finished
   * while the document had changed (an edit, or an undo to the state from before the written one).
   */
  readonly diskStale: boolean;
  /**
   * Writes the current schema. `afterWrite` runs when the write has ended and its outcome is
   * recorded, before the promise of `inFlight` resolves: it may start the next write.
   */
  start(afterWrite: (ok: boolean) => void): void;
  /** The schema was replaced: what the disk holds no longer matters for the loaded one. */
  forgetStale(): void;
  /** Nothing is unsaved: an old error is moot. */
  clearError(): void;
}

export function createWriter({ store, save }: WriterOptions): Writer {
  let lastError: Error | null = null;
  let diskStale = false;
  let inFlight: Promise<boolean> | null = null;

  const start = (afterWrite: (ok: boolean) => void) => {
    const snapshot = store.getState().schema;
    // a write started for the old schema must not make the loaded one look unsaved
    const epoch = store.getState().schemaEpoch;
    inFlight = (async () => {
      let ok = true;
      try {
        // the wrapper turns a synchronous throw of `save` into a rejection
        await (async () => save(snapshot))();
      } catch (error) {
        ok = false;
        lastError = error instanceof Error ? error : new Error(String(error));
      }
      inFlight = null;
      if (ok) {
        lastError = null;
        diskStale = store.getState().schemaEpoch === epoch && store.getState().schema !== snapshot;
        if (store.getState().schema === snapshot) store.getState().markSaved();
      }
      afterWrite(ok);
      return ok;
    })();
  };

  return {
    get inFlight() {
      return inFlight;
    },
    get lastError() {
      return lastError;
    },
    get diskStale() {
      return diskStale;
    },
    start,
    forgetStale: () => {
      diskStale = false;
    },
    clearError: () => {
      lastError = null;
    },
  };
}
