import type { SchemaFile } from '../../model';
import type { ContractsFile } from '../../model/contracts';
import type { PersistableState, SchemaOnlyStore } from './persistable-store';
import type { PersistableStore } from './persistable-store';
import { schemaOnlyParts } from './schema-only-store';
import { createScheduler } from './scheduler';
import { deriveStatus, type PersistenceStatus } from './status';
import { createWriter } from './writer';

export type { PersistenceStatus };

/** Quiet period after the LAST edit before the autosave writes, ms. */
export const AUTOSAVE_DELAY_MS = 1000;

/** How `close()` ended: `error` is the error of the last failed write (also kept in `lastError`). */
export type CloseResult = { ok: true } | { ok: false; error: Error };

export interface PersistenceOptions {
  store: PersistableStore;
  /** Write one part. Never called concurrently with each other or with themselves; in a cycle the schema goes first. */
  saveSchema: (schema: SchemaFile) => Promise<unknown>;
  saveContracts: (doc: ContractsFile) => Promise<unknown>;
  /** Read at the moment of every decision, not once. */
  getAutosave: () => boolean;
}

/**
 * Persistence of a store that holds a schema only (the editor store before the contracts part):
 * the same behaviour as `PersistenceOptions` with the contracts part absent.
 */
export interface SchemaOnlyPersistenceOptions {
  store: SchemaOnlyStore;
  /** Writes one schema. Never called concurrently with itself. */
  save: (schema: SchemaFile) => Promise<unknown>;
  /** Read at the moment of every decision, not once. */
  getAutosave: () => boolean;
}

export interface Persistence {
  readonly status: PersistenceStatus;
  /** The error of the last failed write; null after a successful write or when nothing is unsaved. */
  readonly lastError: Error | null;
  /**
   * Writes the unsaved changes now (also when autosave is off) and resolves when no write is left
   * to do. Never rejects: read `status` / `lastError` for the result. Nothing unsaved: no write.
   */
  save(): Promise<void>;
  /**
   * Resolves when the pending, running and repeated writes are done. Starts a write only while
   * autosave is on; with autosave off it waits for a running write and the caller checks
   * `hasUnsavedChanges()`. Never rejects.
   */
  flush(): Promise<void>;
  /**
   * What a caller does before it drops the schema: `flush()`, then `save()` when something is still unsaved
   * (autosave off, or the write failed). Resolves to true when nothing is left unsaved. Never rejects.
   */
  saveAll(): Promise<boolean>;
  /** Some part is unsaved or a write is running over an unsaved state. */
  hasUnsavedChanges(): boolean;
  /** There are no unsaved changes of the contracts and no write of them is running. */
  contractsSettled(): boolean;
  /** Calls `listener` after every change of `status` or `lastError`. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Drops the store subscription, the timer and the listeners. A running write is not cancelled. */
  dispose(): void;
  /**
   * The final flush of a session that goes away: at once drops the store subscription and the timer
   * (no write starts from them any more), then, with autosave on, waits for the running write and
   * writes again while the schema is unsaved, until it is clean or a write fails. With autosave off
   * it only waits for a running write. Then drops the listeners (they hear the whole run). Never
   * rejects; a failed write is in the result and stays in `status` / `lastError`. Idempotent.
   */
  close(): Promise<CloseResult>;
}

const contractsDoc = (state: PersistableState) =>
  state.contracts.kind === 'ready' ? state.contracts.doc : null;

/** A part of the document moved: another reference or another revision. */
const changed = (state: PersistableState, prev: PersistableState) =>
  state.schema !== prev.schema ||
  state.schemaRev !== prev.schemaRev ||
  contractsDoc(state) !== contractsDoc(prev) ||
  state.contractsRev !== prev.contractsRev;

export function createPersistence(options: PersistenceOptions): Persistence;
export function createPersistence(options: SchemaOnlyPersistenceOptions): Persistence;
export function createPersistence(
  options: PersistenceOptions | SchemaOnlyPersistenceOptions,
): Persistence {
  const { getAutosave } = options;

  let status: PersistenceStatus = 'saved';
  const listeners = new Set<() => void>();

  const { store, saveSchema, saveContracts } =
    'save' in options ? schemaOnlyParts(options) : options;
  const writer = createWriter({ store, saveSchema, saveContracts });

  const isDirty = () => writer.unsaved;

  const refresh = () => {
    if (writer.inFlight === null && !isDirty()) writer.clearError();
    const next = deriveStatus({
      writing: writer.inFlight !== null,
      dirty: isDirty(),
      failed: writer.lastError !== null,
    });
    if (next === status) return;
    status = next;
    for (const listener of [...listeners]) listener();
  };

  const scheduler = createScheduler({
    writer,
    delayMs: AUTOSAVE_DELAY_MS,
    isDirty,
    getAutosave,
    onChange: refresh,
  });

  const unsubscribe = store.subscribe((state, prev) => {
    if (scheduler.disposed) return;
    // the only change of the epoch is a replaced schema
    if (state.schemaEpoch !== prev.schemaEpoch) writer.forgetStale('schema');
    // a contracts document that is not loaded has no disk state to compare with
    if (state.contracts.kind !== 'ready') writer.forgetStale('contracts');
    // a new reference with the same revision (a reconciliation, a sweep) restarts the quiet period too,
    // but it writes nothing: the timer writes only when `isDirty`
    if (changed(state, prev)) scheduler.schemaChanged();
    refresh();
  });

  // no write starts from the timer or the store any more; the listeners stay
  const detach = () => {
    scheduler.detach();
    unsubscribe();
  };

  let closing: Promise<CloseResult> | null = null;

  scheduler.begin();
  refresh();

  const saveNow = () => scheduler.settle(() => true);
  const flush = () => scheduler.settle(getAutosave);

  return {
    get status() {
      return status;
    },
    get lastError() {
      return writer.lastError;
    },
    save: saveNow,
    flush,
    saveAll: async () => {
      await flush();
      if (isDirty()) await saveNow();
      return !isDirty();
    },
    hasUnsavedChanges: isDirty,
    contractsSettled: () => writer.contractsSettled,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      detach();
      listeners.clear();
    },
    close: () => {
      closing ??= (async () => {
        // already disposed: the session is closed, there is nothing to write any more
        const mayWrite = !scheduler.disposed;
        detach();
        await scheduler.settle(getAutosave, mayWrite);
        listeners.clear();
        return writer.lastError === null ? { ok: true } : { ok: false, error: writer.lastError };
      })();
      return closing;
    },
  };
}
