import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { SAVE_SIGN } from '@/common/constants/editor/save-sign';
import type { DocPart } from './doc-part';
import type { PersistableState, PersistableStore } from './persistable-store';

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

/** What `Writer.start` is told beyond the callback. */
export interface WriteStartOptions {
  isContractsOnly: boolean;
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
   * recorded, before the promise of `inFlight` resolves: it may start the next cycle. With `isContractsOnly` the cycle
   * is the contracts alone, to lie beside a schema whose record another action brought back (G-41): no sheet.
   */
  start(afterWrite: (ok: boolean) => void, options?: WriteStartOptions): void;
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
  | typeof SAVE_SIGN.schemaWritten
  | typeof SAVE_SIGN.schemaMoved
  | typeof SAVE_SIGN.contractsWritten
  /** The write of an unedited schema left its file as it lay. */
  | typeof SAVE_SIGN.sheetKept
  /** The schema is gone from the project, or its file is: an error of either part, or a success of the contracts. */
  | typeof SAVE_SIGN.schemaLost
  /** The folder holds another project: an error of either part. */
  | typeof SAVE_SIGN.foreignProject
  /** The write of the schema brought its record back into `project.json`, or put its file where there was none. */
  | typeof SAVE_SIGN.schemaReturned;

export interface DemandedSave {
  schema: number;
  contracts: number;
  sheetKept?: boolean;
}

export interface WriterContext extends Readonly<WriterOptions> {
  lastError: Error | null;
  /** The error of the sheet, refused in this cycle, or before and unsaved ever since. */
  sheetFailure: Error | null;
  /** The last answer of `failure`: it is read as a snapshot, so a new object only for a new content. */
  told: SaveFailure | null;
  staleSchema: boolean;
  staleContracts: boolean;
  /**
   * The revisions at `demand`. While both stand nothing is edited, whatever else holds a part unsaved (a refused
   * record). Dropped when an edit reaches the disk, or a cycle passes with nothing left unsaved. `sheetKept`: what the
   * last write of the schema that said anything of its file said; only beside a kept one do the contracts stay (G-56).
   */
  demanded: DemandedSave | null;
  /** A write of the contracts found the schema gone (SSD-944): the sheet is owed until a write of it passes. */
  owed: boolean;
  contractsWriting: boolean;
  /** The revision of the contracts that had nothing unsaved when the record of the schema came back (FR-3). */
  untouchedRev: number | null;
  /** `holdContracts`, until a write of the contracts passes. */
  held: boolean;
  /** The last write of the schema asked for the contracts to go beside it (`markContractsUnsaved`). */
  brought: boolean;
  inFlight: Promise<boolean> | null;
}

/** What one write of the schema holds from the moment before it. */
export interface SchemaWrite {
  snapshot: SchemaFile;
  epoch: number;
  rev: number;
  mark: ReadonlySet<number> | undefined;
  /** Nothing is edited since `demand`. */
  onlyGone: boolean;
  /** The write only adds what the disk lacks. */
  adds: boolean;
}

/** What the caller of a write of the schema knows of it. */
export interface SchemaWriteOptions {
  /** This cycle has just found the schema gone. */
  isLossFound: boolean;
}

/** A refused write of the schema: its error and the state of the store as it was told of it. */
export interface RefusedSchemaWrite {
  error: unknown;
  state: PersistableState;
}

/** What one write of the contracts holds from the moment before it. */
export interface ContractsWrite {
  doc: ContractsFile;
  rev: number;
  epoch: number;
  mark: ReadonlySet<number> | undefined;
  /** Nothing is edited since `demand`. */
  bare: boolean;
  /** Also the schema file was left as it lay: a file of this schema stays as it is. */
  keep: boolean;
  /** The contracts have no edits of their own. */
  untouched: boolean;
}

/** One run of `Writer.start`. */
export interface WriteCycle {
  afterWrite: (ok: boolean) => void;
  isContractsOnly: boolean | undefined;
  failures: Error[];
  // the schema was written (or tried) in this cycle; its refusal was that of a schema that is gone
  schemaTried: boolean;
  schemaGone: boolean;
}
