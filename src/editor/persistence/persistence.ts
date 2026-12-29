import type { PersistableState } from '../../common/types/editor/persistable-store';
import type {
  PersistenceOptions,
  Persistence,
  CloseResult,
} from '../../common/types/editor/persistence';
import type { PersistenceContext } from '../../common/types/editor/persistence-context';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import { PERSISTENCE_STATUS } from '../../common/constants/editor/persistence-status';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import { DOC_PART } from '../../common/constants/model/doc-part';
import { createScheduler } from './scheduler';
import { refreshStatus, waitUntilIdle, watchSaveEnd } from './status-watch';
import { createWriter } from './writer';

/** Quiet period after the LAST edit before the autosave writes, ms. */
export const AUTOSAVE_DELAY_MS = 1000;

export function createPersistence(options: PersistenceOptions): Persistence {
  const context = createPersistenceContext(options);

  context.unsubscribe = context.store.subscribe((state, prev) =>
    handleStoreChange(context, state, prev),
  );
  context.scheduler.begin();
  refreshStatus(context);

  return {
    get status() {
      return context.status;
    },
    get lastError() {
      return context.writer.lastError;
    },
    get contractsRefused() {
      return context.writer.contractsRefused;
    },
    get failure() {
      return context.writer.failure;
    },
    save: () => saveChanges(context),
    flush: () => flushSaving(context),
    underWay: () => findSaveUnderWay(context),
    onSaveEnd: (listener) => addSaveEndListener(context, listener),
    hold: () => holdSaving(context),
    saveAll: () => saveAllChanges(context),
    hasUnsavedChanges: () => context.writer.unsaved,
    contractsSettled: () => context.writer.contractsSettled,
    bringContracts: () => bringContracts(context),
    subscribe: (listener) => addStatusListener(context, listener),
    dispose: () => disposePersistence(context),
    close: () => closePersistence(context),
  };
}

function createPersistenceContext(options: PersistenceOptions): PersistenceContext {
  const { getAutosave, store, saveSchema, saveContracts } = options;
  const writer = createWriter({ store, saveSchema, saveContracts });
  // the arrows read `context` when they are called, and the scheduler calls none of them while it is made
  const context: PersistenceContext = {
    store,
    writer,
    getAutosave,
    gone: () => options.gone?.(),
    status: PERSISTENCE_STATUS.saved,
    listeners: new Set(),
    endListeners: new Set(),
    settling: new Set(),
    holds: 0,
    watchingEnd: false,
    unsubscribe: () => undefined,
    closing: null,
    scheduler: createScheduler({
      writer,
      delayMs: AUTOSAVE_DELAY_MS,
      isDirty: () => writer.unsaved,
      getAutosave: () => context.holds === 0 && getAutosave(),
      onChange: () => refreshStatus(context),
    }),
  };

  return context;
}

function contractsDoc(state: PersistableState): ContractsFile | null {
  return state.contracts.kind === CONTRACTS_PHASE.ready ? state.contracts.doc : null;
}

function isSchemaChanged(state: PersistableState, prev: PersistableState): boolean {
  return state.schema !== prev.schema || state.schemaRev !== prev.schemaRev;
}

function isContractsChanged(state: PersistableState, prev: PersistableState): boolean {
  return contractsDoc(state) !== contractsDoc(prev) || state.contractsRev !== prev.contractsRev;
}

/** A part of the document moved: another reference or another revision. */
function isDocumentChanged(state: PersistableState, prev: PersistableState): boolean {
  return isSchemaChanged(state, prev) || isContractsChanged(state, prev);
}

function handleStoreChange(
  context: PersistenceContext,
  state: PersistableState,
  prev: PersistableState,
): void {
  if (context.scheduler.disposed) {
    return;
  }

  // the only change of the epoch is a replaced schema
  if (state.schemaEpoch !== prev.schemaEpoch) {
    context.writer.forgetStale(DOC_PART.schema);
  }

  // a contracts document that is not loaded has no disk state to compare with
  if (state.contracts.kind !== CONTRACTS_PHASE.ready) {
    context.writer.forgetStale(DOC_PART.contracts);
  }

  // a new reference with the same revision (a reconciliation, a sweep) restarts the quiet period too,
  // but it writes nothing: the timer writes only when something is unsaved (`writer.unsaved`)
  if (isDocumentChanged(state, prev)) {
    context.scheduler.schemaChanged();
  }

  refreshStatus(context);
}

/** `scheduler.settle`, counted among the running calls until it ends. */
function settleSaving(
  context: PersistenceContext,
  mayStart: () => boolean,
  afterDetach?: boolean,
): Promise<void> {
  const run = context.scheduler.settle(mayStart, afterDetach);

  context.settling.add(run);

  function forgetRun(): void {
    context.settling.delete(run);
  }

  void run.then(forgetRun, forgetRun);

  return run;
}

function saveNow(context: PersistenceContext): Promise<void> {
  return context.holds > 0 ? waitUntilIdle(context) : settleSaving(context, () => true);
}

function flushSaving(context: PersistenceContext): Promise<void> {
  return context.holds > 0 ? waitUntilIdle(context) : settleSaving(context, context.getAutosave);
}

function saveChanges(context: PersistenceContext): Promise<void> {
  if (context.holds === 0 && context.gone() && context.writer.inFlight === null) {
    const { schemaDirty, contractsDirty } = context.store.getState();

    if (!schemaDirty && !contractsDirty) {
      context.writer.demand();
    }
  }

  return saveNow(context);
}

async function saveAllChanges(context: PersistenceContext): Promise<boolean> {
  await flushSaving(context);

  if (context.writer.unsaved) {
    await saveNow(context);
  }

  return !context.writer.unsaved;
}

function findSaveUnderWay(context: PersistenceContext): Promise<void> | null {
  return context.writer.inFlight === null ? null : waitUntilIdle(context);
}

function holdSaving(context: PersistenceContext): () => void {
  context.holds += 1;
  let released = false;

  return () => {
    if (!released) {
      context.holds -= 1;
    }

    released = true;
  };
}

async function bringContracts(context: PersistenceContext): Promise<boolean> {
  while (context.writer.inFlight !== null) {
    await context.writer.inFlight;
  }

  const loaded = context.store.getState().contracts.kind === CONTRACTS_PHASE.ready;

  if (context.scheduler.disposed || !loaded) {
    return true;
  }

  if (!context.writer.contractsSettled) {
    context.writer.holdContracts();

    return true;
  }

  context.scheduler.writeContracts();
  // with the cycle the autosave may have asked for meanwhile
  await waitUntilIdle(context);

  // something is left and it is no edit of the sheet: the save repeats it and puts the schema back (FR-2). Asked
  // before every write: a sheet edited meanwhile is not written unasked
  if (context.holds === 0) {
    await settleSaving(context, () => !context.store.getState().schemaDirty);
  }

  return context.writer.contractsSettled && !context.writer.diskStale;
}

function addStatusListener(context: PersistenceContext, listener: () => void): () => void {
  context.listeners.add(listener);

  return () => {
    context.listeners.delete(listener);
  };
}

function addSaveEndListener(context: PersistenceContext, listener: () => void): () => void {
  context.endListeners.add(listener);
  watchSaveEnd(context);

  return () => {
    context.endListeners.delete(listener);
  };
}

// no write starts from the timer or the store any more; the listeners stay
function detachSaving(context: PersistenceContext): void {
  const { unsubscribe } = context;

  context.scheduler.detach();
  unsubscribe();
}

function disposePersistence(context: PersistenceContext): void {
  detachSaving(context);
  context.listeners.clear();
  context.endListeners.clear();
}

function closePersistence(context: PersistenceContext): Promise<CloseResult> {
  context.closing ??= closeSession(context);

  return context.closing;
}

async function closeSession(context: PersistenceContext): Promise<CloseResult> {
  // already disposed: the session is closed, there is nothing to write any more
  const mayWrite = !context.scheduler.disposed && context.holds === 0;

  detachSaving(context);
  await settleSaving(context, context.getAutosave, mayWrite);
  context.listeners.clear();
  context.endListeners.clear();

  const { lastError } = context.writer;

  return lastError === null ? { ok: true } : { ok: false, error: lastError };
}
