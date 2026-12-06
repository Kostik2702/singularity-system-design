import type { SchemaFile } from '../../model';
import type { EditorStore } from '../core/store';

/** Same values as `SaveState` of the status bar. */
export type PersistenceStatus = 'saved' | 'dirty' | 'saving' | 'error';

/** Quiet period after the LAST edit before the autosave writes, ms. */
export const AUTOSAVE_DELAY_MS = 1000;

export interface PersistenceOptions {
  store: EditorStore;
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
  hasUnsavedChanges(): boolean;
  /** Calls `listener` after every change of `status` or `lastError`. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Drops the store subscription, the timer and the listeners. A running write is not cancelled. */
  dispose(): void;
}

export function createPersistence(options: PersistenceOptions): Persistence {
  const { store, save, getAutosave } = options;

  let status: PersistenceStatus = 'saved';
  let lastError: Error | null = null;
  let failed = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // the autosave timer fired while a write was running: write again right after it
  let rerun = false;
  // resolves to whether the write succeeded; never rejects
  let inFlight: Promise<boolean> | null = null;
  const listeners = new Set<() => void>();

  // The store compares the current state with the state of its last `markSaved`. A write that
  // finished while the document had moved on (an edit, or an undo to the state from before the
  // written one) leaves the store clean-looking although the disk holds another state.
  let diskStale = false;
  // counts `replaceSchema` calls of the store, so that a write started for the old schema does not
  // make the loaded one look unsaved
  let replaceCount = 0;

  const isDirty = () => store.getState().isDirty || diskStale;

  const refresh = () => {
    if (inFlight === null && !isDirty()) {
      // nothing is unsaved (saved, or undone to the saved state): an old error is moot
      failed = false;
      lastError = null;
    }
    const next: PersistenceStatus =
      inFlight !== null ? 'saving' : !isDirty() ? 'saved' : failed ? 'error' : 'dirty';
    if (next === status) return;
    status = next;
    for (const listener of [...listeners]) listener();
  };

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const startWrite = () => {
    clearTimer();
    rerun = false;
    const snapshot = store.getState().schema;
    const epoch = replaceCount;
    inFlight = (async () => {
      let ok = true;
      try {
        // the wrapper turns a synchronous throw of `save` into a rejection
        await (async () => save(snapshot))();
      } catch (error) {
        ok = false;
        failed = true;
        lastError = error instanceof Error ? error : new Error(String(error));
      }
      inFlight = null;
      if (ok) {
        failed = false;
        lastError = null;
        diskStale = replaceCount === epoch && store.getState().schema !== snapshot;
        if (store.getState().schema === snapshot) store.getState().markSaved();
      }
      // decided after `diskStale` is updated: after an undo during the write the store looks clean
      const repeat = ok && rerun && isDirty() && getAutosave();
      rerun = false;
      if (repeat) startWrite();
      refresh();
      return ok;
    })();
    refresh();
  };

  const onTimer = () => {
    timer = null;
    if (disposed || !getAutosave()) return;
    if (inFlight !== null) {
      rerun = true;
      return;
    }
    if (isDirty()) startWrite();
  };

  /** Waits for the running write and keeps writing while `mayStart()` allows; stops at the first failure. */
  const settle = async (mayStart: () => boolean) => {
    for (;;) {
      if (inFlight !== null) {
        if (!(await inFlight)) return;
        continue;
      }
      if (disposed || !isDirty() || !mayStart()) return;
      startWrite();
    }
  };

  const unsubscribe = store.subscribe((state, prev) => {
    if (disposed) return;
    if (state.schema !== prev.schema) {
      // the timer is always armed and `getAutosave` is read when it fires, so a switch of the
      // setting between the edit and the firing is honoured
      // `replaceSchema`: the only change of the schema that leaves a clean store with no history
      if (!state.isDirty && !state.canUndo && !state.canRedo) {
        replaceCount += 1;
        diskStale = false;
      }
      clearTimer();
      // during a write the store may look clean (undo to the state before it): the timer still has
      // to look at the result
      if (isDirty() || inFlight !== null) timer = setTimeout(onTimer, AUTOSAVE_DELAY_MS);
    }
    refresh();
  });

  if (isDirty()) timer = setTimeout(onTimer, AUTOSAVE_DELAY_MS);
  refresh();

  return {
    get status() {
      return status;
    },
    get lastError() {
      return lastError;
    },
    save: () => settle(() => true),
    flush: () => settle(getAutosave),
    hasUnsavedChanges: isDirty,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      disposed = true;
      rerun = false;
      clearTimer();
      unsubscribe();
      listeners.clear();
    },
  };
}
