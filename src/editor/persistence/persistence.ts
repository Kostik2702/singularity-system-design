import type { PersistableState } from '@/common/types/editor/persistable-store';
import type {
  PersistenceOptions,
  Persistence,
  CloseResult,
} from '@/common/types/editor/persistence';
import type { PersistenceContext } from '@/common/types/editor/persistence-context';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { PERSISTENCE_STATUS } from '@/common/constants/editor/persistence-status';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { createScheduler } from './scheduler';
import { refreshStatus, waitUntilIdle, watchSaveEnd } from './status-watch';
import { createWriter } from './writer';

/** Counted from the LAST edit. */
export const AUTOSAVE_DELAY_MS = 1000;

export function createPersistence(options: PersistenceOptions): Persistence {
  const context = createPersistenceContext(options);

  context.unsubscribe = context.store.subscribe((state, previous) =>
    handleStoreChange(context, state, previous),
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
    get hasRefusedContracts() {
      return context.writer.hasRefusedContracts;
    },
    get failure() {
      return context.writer.failure;
    },
    get windowOnlyPart() {
      return context.writer.windowOnlyPart;
    },
    save: () => saveChanges(context),
    flush: () => flushSaving(context),
    underWay: () => findSaveUnderWay(context),
    onSaveEnd: (listener) => addSaveEndListener(context, listener),
    hold: () => holdSaving(context),
    saveAll: () => saveAllChanges(context),
    hasUnsavedChanges: () => context.writer.hasUnsavedChanges,
    hasSettledContracts: () => context.writer.hasSettledContracts,
    bringContracts: () => bringContracts(context),
    subscribe: (listener) => addStatusListener(context, listener),
    dispose: () => disposePersistence(context),
    close: () => closePersistence(context),
  };
}

function createPersistenceContext(options: PersistenceOptions): PersistenceContext {
  const { isAutosaveOn, store, saveSchema, saveContracts } = options;
  const writer = createWriter({ store, saveSchema, saveContracts });
  // The arrows read `context` when they are called, and the scheduler calls none of them while it
  // is made
  const context: PersistenceContext = {
    store,
    writer,
    isAutosaveOn,
    isGone: () => options.isGone?.(),
    status: PERSISTENCE_STATUS.saved,
    listeners: new Set(),
    endListeners: new Set(),
    settling: new Set(),
    holds: 0,
    isWatchingEnd: false,
    unsubscribe: () => undefined,
    closing: null,
    scheduler: createScheduler({
      writer,
      delayMs: AUTOSAVE_DELAY_MS,
      isDirty: () => writer.hasUnsavedChanges,
      isAutosaveOn: () => context.holds === 0 && isAutosaveOn(),
      onChange: () => refreshStatus(context),
    }),
  };

  return context;
}

function contractsDoc(state: PersistableState): ContractsFile | null {
  return state.contracts.kind === CONTRACTS_PHASE.ready ? state.contracts.doc : null;
}

function isSchemaChanged(state: PersistableState, previous: PersistableState): boolean {
  return state.schema !== previous.schema || state.schemaRevision !== previous.schemaRevision;
}

function isContractsChanged(state: PersistableState, previous: PersistableState): boolean {
  return (
    contractsDoc(state) !== contractsDoc(previous) ||
    state.contractsRevision !== previous.contractsRevision
  );
}

function isDocumentChanged(state: PersistableState, previous: PersistableState): boolean {
  return isSchemaChanged(state, previous) || isContractsChanged(state, previous);
}

function handleStoreChange(
  context: PersistenceContext,
  state: PersistableState,
  previous: PersistableState,
): void {
  if (context.scheduler.isDisposed) {
    return;
  }

  // The only change of the epoch is a replaced schema
  if (state.schemaEpoch !== previous.schemaEpoch) {
    context.writer.forgetStale(DOC_PART.schema);
  }

  // A contracts document that is not loaded has no disk state to compare with
  if (state.contracts.kind !== CONTRACTS_PHASE.ready) {
    context.writer.forgetStale(DOC_PART.contracts);
  }

  // A new reference with the same revision (a reconciliation, a sweep) restarts the quiet period
  // too, but writes nothing: the timer writes only what `writer.hasUnsavedChanges` reports
  if (isDocumentChanged(state, previous)) {
    context.scheduler.schemaChanged();
  }

  refreshStatus(context);
}

function settleSaving(
  context: PersistenceContext,
  mayStart: () => boolean,
  isAfterDetach?: boolean,
): Promise<void> {
  const run = context.scheduler.settle(mayStart, isAfterDetach);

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
  return context.holds > 0 ? waitUntilIdle(context) : settleSaving(context, context.isAutosaveOn);
}

function saveChanges(context: PersistenceContext): Promise<void> {
  if (context.holds === 0 && context.isGone() && context.writer.inFlight === null) {
    const { hasUnsavedSchema, hasUnsavedContracts } = context.store.getState();

    if (!hasUnsavedSchema && !hasUnsavedContracts) {
      context.writer.demand();
    }
  }

  return saveNow(context);
}

async function saveAllChanges(context: PersistenceContext): Promise<boolean> {
  await flushSaving(context);

  if (context.writer.hasUnsavedChanges) {
    await saveNow(context);
  }

  return !context.writer.hasUnsavedChanges;
}

function findSaveUnderWay(context: PersistenceContext): Promise<void> | null {
  return context.writer.inFlight === null ? null : waitUntilIdle(context);
}

function holdSaving(context: PersistenceContext): () => void {
  context.holds += 1;
  let isReleased = false;

  return () => {
    if (!isReleased) {
      context.holds -= 1;
    }

    isReleased = true;
  };
}

async function bringContracts(context: PersistenceContext): Promise<boolean> {
  while (context.writer.inFlight !== null) {
    await context.writer.inFlight;
  }

  const isLoaded = context.store.getState().contracts.kind === CONTRACTS_PHASE.ready;

  if (context.scheduler.isDisposed || !isLoaded) {
    return true;
  }

  if (!context.writer.hasSettledContracts) {
    context.writer.holdContracts();

    return true;
  }

  context.scheduler.writeContracts();
  // With the cycle the autosave may have asked for meanwhile
  await waitUntilIdle(context);

  // What is left is no edit of the sheet: the save repeats it and puts the schema back. Asked
  // before every write: a sheet edited meanwhile is not written unasked.
  if (context.holds === 0) {
    await settleSaving(context, () => !context.store.getState().hasUnsavedSchema);
  }

  return context.writer.hasSettledContracts && !context.writer.isDiskStale;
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

// No write starts from the timer or the store any more; the listeners stay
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
  // A disposed scheduler: the session is closed, there is nothing to write any more
  const canWrite = !context.scheduler.isDisposed && context.holds === 0;

  detachSaving(context);
  await settleSaving(context, context.isAutosaveOn, canWrite);
  context.listeners.clear();
  context.endListeners.clear();

  const { lastError } = context.writer;

  return lastError === null ? { ok: true } : { ok: false, error: lastError };
}
