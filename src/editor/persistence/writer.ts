import type { SchemaFile } from '../../model';
import type { ContractsFile } from '../../model/contracts';
import type { PersistableStore, PersistedPart } from './persistable-store';

export interface WriterOptions {
  store: PersistableStore;
  /** Write one part. Never called concurrently with each other or with themselves: `start` is called only while idle. */
  saveSchema: (schema: SchemaFile) => Promise<unknown>;
  /** `untouched`: see `PersistenceOptions.saveContracts`; passed only when true. */
  saveContracts: (doc: ContractsFile, untouched?: true) => Promise<unknown>;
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
   * and the schema only after they were written. The loss of the schema is the exception (FR-2): contracts refused for
   * it go after the schema, once a cycle; a schema refused for it takes the contracts of the cycle with it (FR-6); a
   * schema whose record came back takes its contracts along (FR-3). `afterWrite` runs when the cycle has ended and its outcome is
   * recorded, before the promise of `inFlight` resolves: it may start the next cycle. With `contractsOnly` the cycle
   * is the contracts alone, to lie beside a schema whose record another action brought back (G-41): no sheet.
   */
  start(afterWrite: (ok: boolean) => void, contractsOnly?: boolean): void;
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

/** What a save says beside its outcome: on the value it resolved with, or on the error it rejected with. */
type Sign =
  | 'schemaWritten'
  | 'schemaMoved'
  | 'contractsWritten'
  /** The schema is gone from the project, or its file is: an error of either part, or a success of the contracts. */
  | 'schemaLost'
  /** The write of the schema brought its record back into `project.json`, or put its file where there was none. */
  | 'schemaReturned';

const says = (answer: unknown, sign: Sign): boolean =>
  typeof answer === 'object' &&
  answer !== null &&
  (answer as Partial<Record<Sign, unknown>>)[sign] === true;

export function createWriter({ store, saveSchema, saveContracts }: WriterOptions): PartsWriter {
  let lastError: Error | null = null;
  let staleSchema = false;
  let staleContracts = false;
  let contractsWriting = false;
  /** The revision of the contracts that had nothing unsaved when the record of the schema came back (FR-3). */
  let untouchedRev: number | null = null;
  /** The last write of the schema asked for the contracts to go beside it (`bringContracts`). */
  let brought = false;
  let inFlight: Promise<boolean> | null = null;

  const schemaUnsaved = () => store.getState().schemaDirty || staleSchema;
  // contracts that are not loaded cannot be dirty or stale: there is nothing to write
  const contractsUnsaved = () => {
    const state = store.getState();
    return state.contracts.kind === 'ready' && (state.contractsDirty || staleContracts);
  };

  /**
   * The record of the schema came back, or its file was written for a schema that is gone: the contracts in the window
   * are unsaved, edited or not, and lie next to nothing yet. So it is not a half of a reversal (FR-5, G-27).
   */
  const bringContracts = (mark: ReadonlySet<number> | undefined) => {
    const state = store.getState();
    if (state.contracts.kind !== 'ready') return;
    brought = true;
    if (!contractsUnsaved()) untouchedRev = state.contractsRev;
    if (mark !== undefined) state.markLinkedWritten?.('contracts', mark, true);
  };

  /** Writes the schema; the part is saved when its revision did not change during the write (К-08). */
  const writeSchema = async (): Promise<Error | null> => {
    const before = store.getState();
    const snapshot = before.schema;
    // a write started for the old schema must not make the loaded one look unsaved
    const { schemaEpoch: epoch, schemaRev: rev } = before;
    const mark = before.linkedMark?.();
    let answer: unknown;
    try {
      // the wrapper turns a synchronous throw of `saveSchema` into a rejection
      answer = await (async () => saveSchema(snapshot))();
    } catch (error) {
      // as for the contracts below: the part stays unsaved, also after an undo, and the next cycle writes it
      const now = store.getState();
      if (says(error, 'schemaWritten') && now.schemaEpoch === epoch) {
        // `project.json` names another file: which steps of a reversal that one holds is not known, so they stay as
        // they were, and only the part is marked unsaved. Else the written file is the named one
        if (says(error, 'schemaMoved')) staleSchema = true;
        else if (mark !== undefined) {
          now.markLinkedWritten?.('schema', mark, true);
          if (says(error, 'schemaLost')) bringContracts(mark);
        }
      }
      return asError(error);
    }
    const after = store.getState();
    const sameEpoch = after.schemaEpoch === epoch;
    staleSchema = sameEpoch && after.schemaRev !== rev;
    if (sameEpoch && after.schemaRev === rev) after.markSaved('schema');
    else if (sameEpoch && mark !== undefined) after.markLinkedWritten?.('schema', mark);
    if (sameEpoch && says(answer, 'schemaReturned')) bringContracts(mark);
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
    const untouched = untouchedRev === rev;
    let answer: unknown;
    contractsWriting = true;
    try {
      answer = await (async () => (untouched ? saveContracts(doc, true) : saveContracts(doc)))();
    } catch (error) {
      // the file is on disk and only the stamp failed: the part stays unsaved (the next cycle repeats the stamp),
      // but the store has to know what the disk holds (the reversal steps) and keep the part dirty, so that the next
      // save writes it back (С-27). Not for a schema replaced meanwhile.
      if (says(error, 'contractsWritten') && mark !== undefined) {
        const now = store.getState();
        if (now.schemaEpoch === epoch && now.contracts.kind === 'ready') {
          now.markLinkedWritten?.('contracts', mark, true);
        }
      }
      return asError(error);
    } finally {
      contractsWriting = false;
    }
    untouchedRev = null;
    const after = store.getState();
    // G-26: written beside a schema that has no record. Set before anything is marked: nothing may look saved between
    if (says(answer, 'schemaLost') && after.schemaEpoch === epoch) staleSchema = true;
    // the document left `ready` during the write: nothing of it is unsaved any more
    const loaded = after.contracts.kind === 'ready';
    staleContracts = loaded && after.contractsRev !== rev;
    if (loaded && after.contractsRev === rev) after.markSaved('contracts');
    else if (loaded && mark !== undefined) after.markLinkedWritten?.('contracts', mark);
    return null;
  };

  const start = (afterWrite: (ok: boolean) => void, contractsOnly?: boolean) => {
    inFlight = (async () => {
      const failures: Error[] = [];
      const record = (failure: Error | null) => {
        if (failure === null) return;
        failures.push(failure);
        lastError = failure;
      };
      const linkedUnsaved = () => store.getState().linkedUnsaved === true;
      // the schema was written (or tried) in this cycle; its refusal was that of a schema that is gone
      let schemaTried = false;
      let schemaGone = false;
      const trySchema = async (): Promise<boolean> => {
        brought = false;
        const failure = await writeSchema();
        schemaTried = true;
        schemaGone = says(failure, 'schemaLost');
        record(failure);
        return failure === null;
      };
      /** The contracts, and the one pass "schema, then contracts" that their refusal for a lost schema asks for. */
      const tryContracts = async () => {
        const failure = await writeContracts();
        const pass =
          says(failure, 'schemaLost') && !schemaTried && (schemaUnsaved() || contractsUnsaved());
        // the refusal of the pass is not an error of the cycle: what follows it answers
        if (!pass) record(failure);
        else if ((await trySchema()) && contractsUnsaved()) record(await writeContracts());
      };
      if (contractsOnly) {
        // after `inFlight` is set: the mark changes the store, and that must read as a write under way
        await null;
        bringContracts(store.getState().linkedMark?.());
        record(await writeContracts());
      } else if (linkedUnsaved() && contractsUnsaved()) {
        // a linked step (a reversal) changed both parts: the schema goes only after the contracts of it are on disk
        await tryContracts();
        // a contracts edit during the write leaves the disk stale: the next cycle writes the contracts again, then the schema
        if (!schemaTried && failures.length === 0 && !staleContracts && schemaUnsaved()) {
          // the record came back with it: the contracts go beside it once more
          if ((await trySchema()) && brought && contractsUnsaved()) await tryContracts();
        }
      } else {
        // `start` is called when something is unsaved; a caller that insists on a clean store gets the schema written
        if (schemaUnsaved() || !contractsUnsaved()) await trySchema();
        // decided after the schema write: contracts edited during it go in the same cycle, unless a linked step appeared
        // during it: that cycle began without it, and the next one writes the contracts first
        if (!schemaGone && contractsUnsaved() && !linkedUnsaved()) await tryContracts();
        // G-26: the contracts were written beside a schema that has no record: it goes in this cycle
        if (!schemaTried && failures.length === 0 && staleSchema) {
          if ((await trySchema()) && brought && contractsUnsaved()) await tryContracts();
        }
      }
      inFlight = null;
      const ok = failures.length === 0;
      // the contracts alone say nothing of a refused sheet: its reason stays while it is unsaved (FR-6)
      if (ok && !(contractsOnly && schemaUnsaved())) lastError = null;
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
      if (part !== 'schema') {
        staleContracts = false;
        untouchedRev = null;
      }
    },
    clearError: () => {
      lastError = null;
    },
  };
}
