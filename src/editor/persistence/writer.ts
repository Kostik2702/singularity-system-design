import type { SchemaFile } from '../../model';
import type { ContractsFile } from '../../model/contracts';
import type { PersistableStore, PersistedPart } from './persistable-store';

export interface WriterOptions {
  store: PersistableStore;
  /** Write one part. Never called concurrently with each other or with themselves: `start` is called only while idle. */
  saveSchema: (schema: SchemaFile, onlyGone?: true) => Promise<unknown>;
  /** `untouched`, `keep`: see `PersistenceOptions.saveContracts`; passed only when true. */
  saveContracts: (doc: ContractsFile, untouched?: true, keep?: true) => Promise<unknown>;
}

/** What the user is told of the standing error. */
export interface SaveFailure {
  readonly error: Error;
  /** The contracts alone were refused, not the sheet. */
  readonly contracts: boolean;
}

/** Writes the unsaved parts of the store and records the outcome in the store; knows nothing of timers. */
export interface Writer {
  /** Resolves to whether every write of the running cycle succeeded; never rejects. Null when idle. */
  readonly inFlight: Promise<boolean> | null;
  /**
   * The error of the last failed write. Null after a cycle without a failure, except that a cycle of the contracts
   * alone keeps the error while a refused sheet is unsaved; null too once nothing is unsaved (`clearError`).
   */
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
  /**
   * The schema is unsaved although nothing of it is edited, until a write of it passes; while nothing is edited since
   * this call the writes only add what the disk lacks: `onlyGone`, and `keep` beside a schema file left as it lay (SSD-835, FR-20, G-53).
   */
  demand(): void;
  /**
   * The disk lacks the loaded contracts: they stay unsaved until a write of them passes, also after an undo. A write
   * that finds no edit of theirs, and every repeat of it, is one of unedited contracts (SSD-931).
   */
  holdContracts(): void;
  /**
   * The standing error speaks of the contracts: only their write was refused. False while it speaks of the sheet:
   * refused in that cycle, or before and unsaved ever since. False without an error.
   */
  readonly contractsRefused: boolean;
  /**
   * What to tell of the standing error; the same object until it changes. While a refused sheet stands
   * (`contractsRefused` false), it is the error of the sheet, unless that one or `lastError` says that the folder
   * holds another project: then `lastError`. Else `lastError`. Null without an error.
   */
  readonly failure: SaveFailure | null;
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
  /** The write of an unedited schema left its file as it lay. */
  | 'sheetKept'
  /** The schema is gone from the project, or its file is: an error of either part, or a success of the contracts. */
  | 'schemaLost'
  /** The folder holds another project: an error of either part. */
  | 'foreignProject'
  /** The write of the schema brought its record back into `project.json`, or put its file where there was none. */
  | 'schemaReturned';

const says = (answer: unknown, sign: Sign): boolean =>
  typeof answer === 'object' &&
  answer !== null &&
  (answer as Partial<Record<Sign, unknown>>)[sign] === true;

export function createWriter({ store, saveSchema, saveContracts }: WriterOptions): PartsWriter {
  let lastError: Error | null = null;
  /** The error of the sheet, refused in this cycle, or before and unsaved ever since. */
  let sheetFailure: Error | null = null;
  /** The last answer of `failure`: it is read as a snapshot, so a new object only for a new content. */
  let told: SaveFailure | null = null;
  let staleSchema = false;
  let staleContracts = false;
  /**
   * The revisions at `demand`. While both stand nothing is edited, whatever else holds a part unsaved (a refused
   * record). Dropped when an edit reaches the disk, or a cycle passes with nothing left unsaved. `sheetKept`: what the
   * last write of the schema that said anything of its file said; only beside a kept one do the contracts stay (G-56).
   */
  let demanded: { schema: number; contracts: number; sheetKept?: boolean } | null = null;
  /** A write of the contracts found the schema gone (SSD-944): the sheet is owed until a write of it passes. */
  let owed = false;
  let contractsWriting = false;
  /** The revision of the contracts that had nothing unsaved when the record of the schema came back (FR-3). */
  let untouchedRev: number | null = null;
  /** `holdContracts`, until a write of the contracts passes. */
  let held = false;
  /** The last write of the schema asked for the contracts to go beside it (`bringContracts`). */
  let brought = false;
  let inFlight: Promise<boolean> | null = null;

  const unedited = ({ schemaRev, contractsRev }: { schemaRev: number; contractsRev: number }) =>
    demanded?.schema === schemaRev && demanded.contracts === contractsRev;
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

    if (state.contracts.kind !== 'ready') {
      return;
    }

    brought = true;

    if (!contractsUnsaved()) {
      untouchedRev = state.contractsRev;
    }

    // held ones are unsaved already, and `recordFailed` would make them read as edited after an undo (G-8)
    if (mark !== undefined) {
      state.markLinkedWritten?.('contracts', mark, !held);
    }
  };

  /** Writes the schema; the part is saved when its revision did not change during the write (К-08). */
  const writeSchema = async (found?: boolean): Promise<Error | null> => {
    const before = store.getState();
    const snapshot = before.schema;
    // a write started for the old schema must not make the loaded one look unsaved
    const { schemaEpoch: epoch, schemaRev: rev } = before;
    const mark = before.linkedMark?.();

    // nothing is edited any more: what is owed only adds what the disk lacks, as after `demand` (G-53)
    if (owed && !before.schemaDirty && !before.contractsDirty && !unedited(before)) {
      demanded = { schema: rev, contracts: before.contractsRev };
    }

    const onlyGone = unedited(before);
    // a repeat of what is owed never changes a sheet nobody edited, whatever the contracts hold (G-13); the pass of
    // the cycle that found the loss writes it as usual
    const adds = onlyGone || (owed && !found && !before.schemaDirty);
    let answer: unknown;

    try {
      // the wrapper turns a synchronous throw of `saveSchema` into a rejection
      answer = await (async () => (adds ? saveSchema(snapshot, true) : saveSchema(snapshot)))();
    } catch (error) {
      // as for the contracts below: the part stays unsaved, also after an undo, and the next cycle writes it
      const now = store.getState();

      if (!onlyGone && says(error, 'schemaWritten')) {
        demanded = null;
      } else if (demanded && (says(error, 'sheetKept') || says(error, 'schemaWritten'))) {
        demanded.sheetKept = says(error, 'sheetKept');
      }

      if (says(error, 'schemaWritten') && now.schemaEpoch === epoch) {
        // `project.json` names another file: which steps of a reversal that one holds is not known, so they stay as
        // they were, and only the part is marked unsaved. Else the written file is the named one
        if (says(error, 'schemaMoved')) {
          staleSchema = true;
        } else if (mark !== undefined) {
          now.markLinkedWritten?.('schema', mark, true);

          if (says(error, 'schemaLost')) {
            bringContracts(mark);
          }
        }
      }

      return asError(error);
    }

    owed = false;

    if (!onlyGone) {
      demanded = null;
    } else if (demanded) {
      demanded.sheetKept = says(answer, 'sheetKept');
    }

    const after = store.getState();
    const sameEpoch = after.schemaEpoch === epoch;

    staleSchema = sameEpoch && after.schemaRev !== rev;

    if (sameEpoch && after.schemaRev === rev) {
      after.markSaved('schema');
    } else if (sameEpoch && mark !== undefined) {
      after.markLinkedWritten?.('schema', mark);
    }

    // with nothing edited the contracts file may be missing although the schema was found: it is looked for
    if (sameEpoch && (onlyGone || says(answer, 'schemaReturned'))) {
      bringContracts(mark);
    }

    return null;
  };

  /** Writes the contracts document of a `ready` phase; the same revision rule as the schema. */
  const writeContracts = async (): Promise<Error | null> => {
    const before = store.getState();

    if (before.contracts.kind !== 'ready') {
      return null;
    }

    const doc = before.contracts.doc;
    const rev = before.contractsRev;
    const epoch = before.schemaEpoch;
    const mark = before.linkedMark?.();
    const bare = unedited(before);
    const keep = bare && demanded?.sheetKept === true;

    if (held && !before.contractsDirty) {
      untouchedRev = rev;
    }

    const untouched = untouchedRev === rev;
    let answer: unknown;

    contractsWriting = true;

    try {
      answer = await (async () => {
        if (keep) {
          return saveContracts(doc, undefined, true);
        }

        return untouched ? saveContracts(doc, true) : saveContracts(doc);
      })();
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

      if (!bare && says(error, 'contractsWritten')) {
        demanded = null;
      }

      // the sheet is unsaved also when the edit that found the loss is undone (SSD-944)
      if (says(error, 'schemaLost') && store.getState().schemaEpoch === epoch) {
        staleSchema = owed = true;
      }

      return asError(error);
    } finally {
      contractsWriting = false;
    }

    untouchedRev = null;
    held = false;
    const after = store.getState();

    // G-26: written beside a schema that has no record. Set before anything is marked: nothing may look saved between
    if (says(answer, 'schemaLost') && after.schemaEpoch === epoch) {
      staleSchema = true;
    }

    // the document left `ready` during the write: nothing of it is unsaved any more
    const loaded = after.contracts.kind === 'ready';

    staleContracts = loaded && after.contractsRev !== rev;

    if (loaded && after.contractsRev === rev) {
      after.markSaved('contracts');
    } else if (loaded && mark !== undefined) {
      after.markLinkedWritten?.('contracts', mark);
    }

    if (!bare) {
      demanded = null;
    }

    return null;
  };

  const start = (afterWrite: (ok: boolean) => void, contractsOnly?: boolean) => {
    // an earlier refusal of the sheet counts only if it is still unsaved as the cycle begins
    if (!schemaUnsaved()) {
      sheetFailure = null;
    }

    inFlight = (async () => {
      const failures: Error[] = [];
      const record = (failure: Error | null) => {
        if (failure === null) {
          return;
        }

        failures.push(failure);
        lastError = failure;
      };

      const linkedUnsaved = () => store.getState().linkedUnsaved === true;
      // the schema was written (or tried) in this cycle; its refusal was that of a schema that is gone
      let schemaTried = false;
      let schemaGone = false;
      const trySchema = async (found?: boolean): Promise<boolean> => {
        brought = false;
        const failure = await writeSchema(found);

        schemaTried = true;
        schemaGone = says(failure, 'schemaLost');
        record(failure);
        sheetFailure = failure;

        return failure === null;
      };

      /** The contracts, and the one pass "schema, then contracts" that their refusal for a lost schema asks for. */
      const tryContracts = async () => {
        const failure = await writeContracts();
        const pass =
          says(failure, 'schemaLost') && !schemaTried && (schemaUnsaved() || contractsUnsaved());

        // the refusal of the pass is not an error of the cycle: what follows it answers
        if (!pass) {
          record(failure);
        } else if ((await trySchema(true)) && contractsUnsaved()) {
          record(await writeContracts());
        }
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
          if ((await trySchema()) && brought && contractsUnsaved()) {
            await tryContracts();
          }
        }
      } else {
        // `start` is called when something is unsaved; a caller that insists on a clean store gets the schema written
        if (schemaUnsaved() || !contractsUnsaved()) {
          await trySchema();
        }

        // decided after the schema write: contracts edited during it go in the same cycle, unless a linked step appeared
        // during it: that cycle began without it, and the next one writes the contracts first
        if (!schemaGone && contractsUnsaved() && !linkedUnsaved()) {
          await tryContracts();
        }

        // G-26: the contracts were written beside a schema that has no record: it goes in this cycle
        if (!schemaTried && failures.length === 0 && staleSchema) {
          if ((await trySchema()) && brought && contractsUnsaved()) {
            await tryContracts();
          }
        }
      }

      inFlight = null;
      const ok = failures.length === 0;

      // that save is over, also when no write of the contracts ran (they are not loaded)
      if (ok && !schemaUnsaved() && !contractsUnsaved()) {
        demanded = null;
      }

      // the contracts alone say nothing of a refused sheet: its reason stays while it is unsaved (FR-6)
      if (ok && !(contractsOnly && sheetFailure && schemaUnsaved())) {
        lastError = null;
        sheetFailure = null;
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
    get contractsRefused() {
      return lastError !== null && sheetFailure === null;
    },
    get failure() {
      if (lastError === null) {
        return (told = null);
      }

      const foreign = says(lastError, 'foreignProject') || says(sheetFailure, 'foreignProject');
      const error = foreign ? lastError : (sheetFailure ?? lastError);
      const contracts = sheetFailure === null;

      if (told?.error !== error || told.contracts !== contracts) {
        told = { error, contracts };
      }

      return told;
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
    demand: () => {
      const { schemaRev, contractsRev } = store.getState();

      demanded = { schema: schemaRev, contracts: contractsRev };
      staleSchema = true;
    },
    holdContracts: () => {
      staleContracts = true;
      held = true;
    },
    forgetStale: (part) => {
      if (part !== 'contracts') {
        staleSchema = false;
        demanded = null;
        owed = false;
      }

      if (part !== 'schema') {
        staleContracts = false;
        untouchedRev = null;
        held = false;
      }
    },
    clearError: () => {
      lastError = null;
      sheetFailure = null;
    },
  };
}
