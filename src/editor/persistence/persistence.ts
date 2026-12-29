import type { PersistableState } from '../../common/types/editor/persistable-store';
import type {
  PersistenceOptions,
  Persistence,
  CloseResult,
} from '../../common/types/editor/persistence';
import type { PersistenceStatus } from '../../common/types/editor/persistence-status';
import { createScheduler } from './scheduler';
import { deriveStatus } from './status';
import { createWriter } from './writer';

/** Quiet period after the LAST edit before the autosave writes, ms. */
export const AUTOSAVE_DELAY_MS = 1000;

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
