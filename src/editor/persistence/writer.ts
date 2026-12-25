import type { SchemaFile } from '../../model';
import type { ContractsFile } from '../../model/contracts';
import type { PersistableStore, PersistedPart } from './persistable-store';

export interface WriterOptions {
  store: PersistableStore;
  /** Write one part. Never called concurrently with each other or with themselves: `start` is called only while idle. */
  saveSchema: (schema: SchemaFile) => Promise<unknown>;
  saveContracts: (doc: ContractsFile) => Promise<unknown>;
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
   * part does not stop the other. With `linkedUnsaved` (a reversal not saved yet) the contracts go first
   * and the schema only after they were written. `afterWrite` runs when the cycle has ended and its outcome is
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

/** A save rejected after its file was written (only the stamp in `project.json` failed). */
const isWritten = (
  error: unknown,
  flag: 'schemaWritten' | 'schemaMoved' | 'contractsWritten',
): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as Partial<Record<typeof flag, unknown>>)[flag] === true;

export function createWriter({ store, saveSchema, saveContracts }: WriterOptions): PartsWriter {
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
    const mark = before.linkedMark?.();
    try {
      // the wrapper turns a synchronous throw of `saveSchema` into a rejection
      await (async () => saveSchema(snapshot))();
    } catch (error) {
      // as for the contracts below: the part stays unsaved, also after an undo, and the next cycle writes it
      const now = store.getState();
      if (isWritten(error, 'schemaWritten') && now.schemaEpoch === epoch) {
        // `project.json` names another file: which steps of a reversal that one holds is not known, so they stay as
        // they were, and only the part is marked unsaved. Else the written file is the named one
        if (isWritten(error, 'schemaMoved')) staleSchema = true;
        else if (mark !== undefined) now.markLinkedWritten?.('schema', mark, true);
      }
      return asError(error);
    }
    const after = store.getState();
    const sameEpoch = after.schemaEpoch === epoch;
    staleSchema = sameEpoch && after.schemaRev !== rev;
    if (sameEpoch && after.schemaRev === rev) after.markSaved('schema');
    else if (sameEpoch && mark !== undefined) after.markLinkedWritten?.('schema', mark);
    return null;
  };

  /** Writes the contracts document of a `ready` phase; the same revision rule as the schema. */
  const writeContracts = async (): Promise<Error | null> => {
    const before = store.getState();
    if (before.contracts.kind !== 'ready') return null;
    const doc = before.contracts.doc;
    const rev = before.contractsRev;
    const epoch = before.schemaEpoch;
    const mark = before.linkedMark?.();
    contractsWriting = true;
    try {
      await (async () => saveContracts(doc))();
    } catch (error) {
      // the file is on disk and only the stamp failed: the part stays unsaved (the next cycle repeats the stamp),
      // but the store has to know what the disk holds (the reversal steps) and keep the part dirty, so that the next
      // save writes it back (С-27). Not for a schema replaced meanwhile.
      if (isWritten(error, 'contractsWritten') && mark !== undefined) {
        const now = store.getState();
        if (now.schemaEpoch === epoch && now.contracts.kind === 'ready') {
          now.markLinkedWritten?.('contracts', mark, true);
        }
      }
      return asError(error);
    } finally {
      contractsWriting = false;
    }
    const after = store.getState();
    // the document left `ready` during the write: nothing of it is unsaved any more
    const loaded = after.contracts.kind === 'ready';
    staleContracts = loaded && after.contractsRev !== rev;
    if (loaded && after.contractsRev === rev) after.markSaved('contracts');
    else if (loaded && mark !== undefined) after.markLinkedWritten?.('contracts', mark);
    return null;
  };

  const start = (afterWrite: (ok: boolean) => void) => {
    inFlight = (async () => {
      const failures: Error[] = [];
      const record = (failure: Error | null) => {
        if (failure === null) return;
        failures.push(failure);
        lastError = failure;
      };
      const linkedUnsaved = () => store.getState().linkedUnsaved === true;
      if (linkedUnsaved() && contractsUnsaved()) {
        // a linked step (a reversal) changed both parts: the schema goes only after the contracts of it are on disk
        record(await writeContracts());
        // a contracts edit during the write leaves the disk stale: the next cycle writes the contracts again, then the schema
        if (failures.length === 0 && !staleContracts && schemaUnsaved())
          record(await writeSchema());
      } else {
        // `start` is called when something is unsaved; a caller that insists on a clean store gets the schema written
        if (schemaUnsaved() || !contractsUnsaved()) record(await writeSchema());
        // decided after the schema write: contracts edited during it go in the same cycle, unless a linked step appeared
        // during it: that cycle began without it, and the next one writes the contracts first
        if (contractsUnsaved() && !linkedUnsaved()) record(await writeContracts());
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
