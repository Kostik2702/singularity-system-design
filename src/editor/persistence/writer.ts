import type { SchemaFile } from '../../model';
import type { ContractsFile } from '../../model/contracts';
import type { PersistableStore, PersistedPart, SchemaOnlyStore } from './persistable-store';
import { schemaOnlyParts } from './schema-only-store';

export interface WriterOptions {
  store: PersistableStore;
  /** Write one part. Never called concurrently with each other or with themselves: `start` is called only while idle. */
  saveSchema: (schema: SchemaFile) => Promise<unknown>;
  saveContracts: (doc: ContractsFile) => Promise<unknown>;
}

/** The writer of a store that holds a schema only: it never writes contracts. */
export interface SchemaOnlyWriterOptions {
  store: SchemaOnlyStore;
  save: (schema: SchemaFile) => Promise<unknown>;
}

/** Writes the unsaved parts of the store and records the outcome in the store; knows nothing of timers. */
export interface Writer {
  /** Resolves to whether every write of the running cycle succeeded; never rejects. Null when idle. */
  readonly inFlight: Promise<boolean> | null;
  /** The error of the last failed write of the last cycle; null after a cycle without a failure. */
  readonly lastError: Error | null;
  /**
   * The store looks clean or moved on although the disk holds another state: a write that finished
   * while the part had changed (an edit, or an undo to the state from before the written one).
   * True when any part is stale.
   */
  readonly diskStale: boolean;
  /**
   * Runs one cycle: writes the schema when it is unsaved, then the contracts when they are. A failed
   * part does not stop the other. `afterWrite` runs when the cycle has ended and its outcome is
   * recorded, before the promise of `inFlight` resolves: it may start the next cycle.
   */
  start(afterWrite: (ok: boolean) => void): void;
  /** A part was replaced (or left): what the disk holds no longer matters for it. Without a part: both. */
  forgetStale(part?: PersistedPart): void;
  /** Nothing is unsaved: an old error is moot. */
  clearError(): void;
}

/** What the persistence layer reads of the writer beyond what the scheduler needs. */
export interface PartsWriter extends Writer {
  /** Some part is unsaved: dirty in the store, or stale on disk. A contracts document that is not `ready` is not a part. */
  readonly unsaved: boolean;
  /** No unsaved changes of the contracts and no write of them is running. */
  readonly contractsSettled: boolean;
}

const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

export function createWriter(options: WriterOptions): PartsWriter;
export function createWriter(options: SchemaOnlyWriterOptions): PartsWriter;
export function createWriter(options: WriterOptions | SchemaOnlyWriterOptions): PartsWriter {
  const { store, saveSchema, saveContracts } =
    'save' in options ? schemaOnlyParts(options) : options;

  let lastError: Error | null = null;
  let staleSchema = false;
  let staleContracts = false;
  let contractsWriting = false;
  let inFlight: Promise<boolean> | null = null;

  const schemaUnsaved = () => store.getState().schemaDirty || staleSchema;
  // contracts that are not loaded cannot be dirty or stale: there is nothing to write
  const contractsUnsaved = () => {
    const state = store.getState();
    return state.contracts.kind === 'ready' && (state.contractsDirty || staleContracts);
  };

  /** Writes the schema; the part is saved when its revision did not change during the write (К-08). */
  const writeSchema = async (): Promise<Error | null> => {
    const before = store.getState();
    const snapshot = before.schema;
    // a write started for the old schema must not make the loaded one look unsaved
    const { schemaEpoch: epoch, schemaRev: rev } = before;
    try {
      // the wrapper turns a synchronous throw of `saveSchema` into a rejection
      await (async () => saveSchema(snapshot))();
    } catch (error) {
      return asError(error);
    }
    const after = store.getState();
    const sameEpoch = after.schemaEpoch === epoch;
    staleSchema = sameEpoch && after.schemaRev !== rev;
    if (sameEpoch && after.schemaRev === rev) after.markSaved('schema');
    return null;
  };

  /** Writes the contracts document of a `ready` phase; the same revision rule as the schema. */
  const writeContracts = async (): Promise<Error | null> => {
    const before = store.getState();
    if (before.contracts.kind !== 'ready') return null;
    const doc = before.contracts.doc;
    const rev = before.contractsRev;
    contractsWriting = true;
    try {
      await (async () => saveContracts(doc))();
    } catch (error) {
      return asError(error);
    } finally {
      contractsWriting = false;
    }
    const after = store.getState();
    // the document left `ready` during the write: nothing of it is unsaved any more
    const loaded = after.contracts.kind === 'ready';
    staleContracts = loaded && after.contractsRev !== rev;
    if (loaded && after.contractsRev === rev) after.markSaved('contracts');
    return null;
  };

  const start = (afterWrite: (ok: boolean) => void) => {
    inFlight = (async () => {
      const failures: Error[] = [];
      // `start` is called when something is unsaved; a caller that insists on a clean store gets the schema written
      if (schemaUnsaved() || !contractsUnsaved()) {
        const failure = await writeSchema();
        if (failure !== null) {
          failures.push(failure);
          lastError = failure;
        }
      }
      // decided after the schema write: contracts edited during it go in the same cycle
      if (contractsUnsaved()) {
        const failure = await writeContracts();
        if (failure !== null) {
          failures.push(failure);
          lastError = failure;
        }
      }
      inFlight = null;
      const ok = failures.length === 0;
      if (ok) lastError = null;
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
      return staleSchema || staleContracts;
    },
    get unsaved() {
      return schemaUnsaved() || contractsUnsaved();
    },
    get contractsSettled() {
      return !contractsUnsaved() && !contractsWriting;
    },
    start,
    forgetStale: (part) => {
      if (part !== 'contracts') staleSchema = false;
      if (part !== 'schema') staleContracts = false;
    },
    clearError: () => {
      lastError = null;
    },
  };
}
