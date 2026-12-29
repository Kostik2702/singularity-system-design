import type { SchemaFile } from '../../model';
import type { ContractsFile } from '../../model/contracts';
import type { PersistableState, PersistableStore } from './persistable-store';
import { createScheduler } from './scheduler';
import { deriveStatus, type PersistenceStatus } from './status';
import { createWriter, type SaveFailure } from './writer';

export type { PersistenceStatus };

/** Quiet period after the LAST edit before the autosave writes, ms. */
export const AUTOSAVE_DELAY_MS = 1000;

/** How `close()` ended: `error` is the error of the last failed write (also kept in `lastError`). */
export type CloseResult = { ok: true } | { ok: false; error: Error };

export interface PersistenceOptions {
  store: PersistableStore;
  /** Write one part. Never called concurrently with each other or with themselves; in a cycle the schema goes first, except with `linkedUnsaved`: the contracts first, and the schema only after they were written. `onlyGone` (only when true): nothing is edited, write only what of the schema the disk lacks (G-53); `sheetKept: true` on the answer or the error says that its file was left as it lay. */
  saveSchema: (schema: SchemaFile, onlyGone?: true) => Promise<unknown>;
  /**
   * Asked by every `save()`: the schema was removed from the project outside and the screen offers to save it (SSD-835,
   * FR-20, G-45). True with nothing edited: the schema is saved all the same, and until an edit that save, its
   * repeats included, only adds what the disk lacks: the schema file, the loaded contracts, the record (G-53).
   */
  gone?: () => boolean;
  /**
   * Either may reject with `schemaWritten` / `contractsWritten: true` on the error: the file is on disk, only the
   * stamp of `project.json` failed. With `schemaWritten` there may be `schemaMoved: true`: `project.json` names another
   * file for the schema than the one written.
   * A schema gone from the project, or one whose file is not there, is told as `schemaLost: true`, on the error of
   * either or on the value the contracts resolve with; a schema whose record the write brought back, or whose file it
   * put where there was none, as `schemaReturned: true` on the value of `saveSchema`: the contracts follow.
   * The order of a cycle after them: `Writer.start`. `untouched` (only when true): the contracts have no edits of their
   * own and are written because the schema came back (FR-3). `keep` (only when true, without `untouched`): nothing at
   * all is edited and the schema file was left as it lay, so a file of this schema stays as it is even when it says
   * otherwise (G-53, G-56).
   */
  saveContracts: (doc: ContractsFile, untouched?: true, keep?: true) => Promise<unknown>;
  /** Read at the moment of every decision, not once. */
  getAutosave: () => boolean;
}

export interface Persistence {
  readonly status: PersistenceStatus;
  /**
   * The error of the last failed write; null after a successful write or when nothing is unsaved. A write of the
   * contracts alone keeps it while a refused sheet is unsaved.
   */
  readonly lastError: Error | null;
  /** `lastError` speaks of the contracts alone, not of the sheet (`PartsWriter.contractsRefused`). */
  readonly contractsRefused: boolean;
  /** The error to show and whether it is of the contracts alone (`PartsWriter.failure`). */
  readonly failure: SaveFailure | null;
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
   * The saving under way: the running write with every cycle and repeat it still leads to. Null when no write
   * runs; else resolves when all of it has ended. Starts no write of its own. Never rejects.
   */
  underWay(): Promise<void> | null;
  /** Calls `listener` each time the saving under way has ended. Returns the unsubscribe function. */
  onSaveEnd(listener: () => void): () => void;
  /**
   * No new saving starts until the returned function is called: not by the timer, `save`, `flush` or
   * `close`. The saving under way goes on to its end, but a repeat asked for by the timer is dropped.
   */
  hold(): () => void;
  /**
   * What a caller does before it drops the schema: `flush()`, then `save()` when something is still unsaved
   * (autosave off, or the write failed). Resolves to true when nothing is left unsaved. Never rejects.
   */
  saveAll(): Promise<boolean>;
  /** Some part is unsaved or a write is running over an unsaved state. */
  hasUnsavedChanges(): boolean;
  /** There are no unsaved changes of the contracts and no write of them is running. */
  contractsSettled(): boolean;
  /**
   * Another action wrote `project.json` and brought the record of the schema back: the loaded contracts go beside it
   * at once, by a cycle of their own that neither autosave off nor `hold` stops and that writes no sheet (FR-25,
   * G-41, K-9). Unsaved edits of the contracts wait for their save and stay unsaved until it, also after an undo
   * (SSD-931). False: the contracts are still not written, or the schema waits for a write. Never rejects.
   */
  bringContracts(): Promise<boolean>;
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

export function createPersistence(options: PersistenceOptions): Persistence {
  const { getAutosave, store, saveSchema, saveContracts } = options;

  let status: PersistenceStatus = 'saved';
  const listeners = new Set<() => void>();

  const writer = createWriter({ store, saveSchema, saveContracts });

  const endListeners = new Set<() => void>();
  // the running calls of `save` / `flush` / `close`: each may start one more cycle after a write ends
  const settling = new Set<Promise<void>>();
  let holds = 0;
  let watchingEnd = false;

  const idle = async () => {
    for (;;) {
      if (writer.inFlight !== null) {
        await writer.inFlight;
      } else if (settling.size > 0) {
        await Promise.allSettled(settling);
      } else {
        return;
      }
    }
  };

  const watchEnd = () => {
    if (watchingEnd || writer.inFlight === null || endListeners.size === 0) {
      return;
    }

    watchingEnd = true;
    void idle().then(() => {
      watchingEnd = false;

      for (const listener of [...endListeners]) {
        listener();
      }
    });
  };

  const isDirty = () => writer.unsaved;

  const refresh = () => {
    // before the early return below: a repeated write does not change the status
    watchEnd();

    if (writer.inFlight === null && !isDirty()) {
      writer.clearError();
    }

    const next = deriveStatus({
      writing: writer.inFlight !== null,
      dirty: isDirty(),
      failed: writer.lastError !== null,
    });

    if (next === status) {
      return;
    }

    status = next;

    for (const listener of [...listeners]) {
      listener();
    }
  };

  const scheduler = createScheduler({
    writer,
    delayMs: AUTOSAVE_DELAY_MS,
    isDirty,
    getAutosave: () => holds === 0 && getAutosave(),
    onChange: refresh,
  });

  const settle = (mayStart: () => boolean, afterDetach?: boolean) => {
    const run = scheduler.settle(mayStart, afterDetach);

    settling.add(run);
    const done = () => void settling.delete(run);

    void run.then(done, done);

    return run;
  };

  const unsubscribe = store.subscribe((state, prev) => {
    if (scheduler.disposed) {
      return;
    }

    // the only change of the epoch is a replaced schema
    if (state.schemaEpoch !== prev.schemaEpoch) {
      writer.forgetStale('schema');
    }

    // a contracts document that is not loaded has no disk state to compare with
    if (state.contracts.kind !== 'ready') {
      writer.forgetStale('contracts');
    }

    // a new reference with the same revision (a reconciliation, a sweep) restarts the quiet period too,
    // but it writes nothing: the timer writes only when `isDirty`
    if (changed(state, prev)) {
      scheduler.schemaChanged();
    }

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

  const saveNow = () => (holds > 0 ? idle() : settle(() => true));
  const flush = () => (holds > 0 ? idle() : settle(getAutosave));

  return {
    get status() {
      return status;
    },
    get lastError() {
      return writer.lastError;
    },
    get contractsRefused() {
      return writer.contractsRefused;
    },
    get failure() {
      return writer.failure;
    },
    save: () => {
      if (holds === 0 && options.gone?.() && writer.inFlight === null) {
        const { schemaDirty, contractsDirty } = store.getState();

        if (!schemaDirty && !contractsDirty) {
          writer.demand();
        }
      }

      return saveNow();
    },
    flush,
    underWay: () => (writer.inFlight === null ? null : idle()),
    onSaveEnd: (listener) => {
      endListeners.add(listener);
      watchEnd();

      return () => {
        endListeners.delete(listener);
      };
    },
    hold: () => {
      holds += 1;
      let released = false;

      return () => {
        if (!released) {
          holds -= 1;
        }

        released = true;
      };
    },
    saveAll: async () => {
      await flush();

      if (isDirty()) {
        await saveNow();
      }

      return !isDirty();
    },
    hasUnsavedChanges: isDirty,
    contractsSettled: () => writer.contractsSettled,
    bringContracts: async () => {
      while (writer.inFlight !== null) {
        await writer.inFlight;
      }

      const loaded = store.getState().contracts.kind === 'ready';

      if (scheduler.disposed || !loaded) {
        return true;
      }

      if (!writer.contractsSettled) {
        writer.holdContracts();

        return true;
      }

      scheduler.writeContracts();
      // with the cycle the autosave may have asked for meanwhile
      await idle();

      // something is left and it is no edit of the sheet: the save repeats it and puts the schema back (FR-2). Asked
      // before every write: a sheet edited meanwhile is not written unasked
      if (holds === 0) {
        await settle(() => !store.getState().schemaDirty);
      }

      return writer.contractsSettled && !writer.diskStale;
    },
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      detach();
      listeners.clear();
      endListeners.clear();
    },
    close: () => {
      closing ??= (async () => {
        // already disposed: the session is closed, there is nothing to write any more
        const mayWrite = !scheduler.disposed && holds === 0;

        detach();
        await settle(getAutosave, mayWrite);
        listeners.clear();
        endListeners.clear();

        return writer.lastError === null ? { ok: true } : { ok: false, error: writer.lastError };
      })();

      return closing;
    },
  };
}
