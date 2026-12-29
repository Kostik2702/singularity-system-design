import type { ContractsFile } from '../model/contracts/contracts-file';
import type { SchemaFile } from '../model/schema/schema';
import type { DocPart } from './doc-part';
import type { PersistableStore } from './persistable-store';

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
  forgetStale(part?: DocPart): void;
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

/** What a save says beside its outcome: on the value it resolved with, or on the error it rejected with. */
export type SaveSign =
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

export interface DemandedSave {
  schema: number;
  contracts: number;
  sheetKept?: boolean;
}
