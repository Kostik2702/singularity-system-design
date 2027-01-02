import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { SAVE_SIGN } from '@/common/constants/editor/save-sign';
import type { DocPart } from './doc-part';
import type { WindowOnlyPart } from './window-only-part';
import type { PersistableState, PersistableStore } from './persistable-store';

export interface WriterOptions {
  store: PersistableStore;
  /** Never called concurrently with each other or with themselves: `start` runs only while idle. */
  saveSchema: (schema: SchemaFile, shouldWriteOnlyMissing?: true) => Promise<unknown>;
  /** `isUntouched`, `shouldKeep`: see `PersistenceOptions.saveContracts`; passed only when true. */
  saveContracts: (doc: ContractsFile, isUntouched?: true, shouldKeep?: true) => Promise<unknown>;
}

export interface SaveFailure {
  readonly error: Error;
  /** The contracts alone were refused, not the sheet. */
  readonly isContractsOnly: boolean;
}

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
  readonly isDiskStale: boolean;
  /**
   * Runs one cycle: the unsaved schema, then the unsaved contracts; a failed part does not stop the
   * other. `afterWrite` may start the next cycle. A reversal and a lost schema change the order:
   * see docs/code/core-types.md.
   */
  start(afterWrite: (ok: boolean) => void, options?: WriteStartOptions): void;
  /** A part was replaced (or left): what the disk holds no longer matters for it. Without a part: both. */
  forgetStale(part?: DocPart): void;
  /** Nothing is unsaved: an old error is moot. */
  clearError(): void;
}

export interface PartsWriter extends Writer {
  /**
   * The schema is unsaved, with nothing of it edited, until a write of it passes. While nothing is edited
   * since this call the writes only add what the disk lacks: `shouldWriteOnlyMissing`, and `shouldKeep` beside a schema
   * file left as it lay.
   */
  demand(): void;
  /**
   * The disk lacks the loaded contracts: they stay unsaved until a write of them passes, also after an
   * undo. A write that finds no edit of theirs, and every repeat of it, is one of unedited contracts.
   */
  holdContracts(): void;
  /**
   * The standing error speaks of the contracts: only their write was refused. False while it speaks of the sheet:
   * refused in that cycle, or before and unsaved ever since. False without an error.
   */
  readonly hasRefusedContracts: boolean;
  /**
   * What to tell of the standing error; the same object until it changes. While a refused sheet stands
   * (`hasRefusedContracts` false), it is the error of the sheet, unless that one or `lastError` says that the folder
   * holds another project: then `lastError`. Else `lastError`. Null without an error.
   */
  readonly failure: SaveFailure | null;
  /**
   * What is nowhere but in this window: an unsaved part that no write has said to lie on disk. The sheet outweighs the
   * contracts; beside an edit of the sheet those have a value of their own. Null otherwise, and always with half of
   * a reversal on disk or, for the contracts, with no contract in the document.
   */
  readonly windowOnlyPart: WindowOnlyPart | null;
  /**
   * Some part is unsaved: dirty in the store, or stale on disk. A contracts document that is not `ready` is not a part.
   */
  readonly hasUnsavedChanges: boolean;
  /** No unsaved changes of the contracts and no write of them is running. */
  readonly hasSettledContracts: boolean;
}

/** What a save says beside its outcome: on the value it resolved with, or on the error it rejected with. */
export type SaveSign =
  | typeof SAVE_SIGN.isSchemaWritten
  | typeof SAVE_SIGN.hasSchemaMoved
  | typeof SAVE_SIGN.hasWrittenContracts
  /** The write of an unedited schema left its file as it lay. */
  | typeof SAVE_SIGN.isSheetKept
  /** The schema is gone from the project, or its file is: an error of either part, or a success of the contracts. */
  | typeof SAVE_SIGN.isSchemaLost
  /** The folder holds another project: an error of either part. */
  | typeof SAVE_SIGN.isForeignProject
  /** The write of the schema brought its record back into `project.json`, or put its file where there was none. */
  | typeof SAVE_SIGN.hasSchemaReturned
  /** Something foreign or newer lies where the sheet goes: an error of either part. */
  | typeof SAVE_SIGN.isForeignSheet
  /** The same of the place of the contracts: an error of theirs. */
  | typeof SAVE_SIGN.hasForeignContracts;

export interface DemandedSave {
  schema: number;
  contracts: number;
  isSheetKept?: boolean;
}

export interface WriterContext extends Readonly<WriterOptions> {
  lastError: Error | null;
  /** The error of the sheet, refused in this cycle, or before and unsaved ever since. */
  sheetFailure: Error | null;
  /** The last answer of `failure`: it is read as a snapshot, so a new object only for a new content. */
  reportedFailure: SaveFailure | null;
  hasStaleSchema: boolean;
  hasStaleContracts: boolean;
  /**
   * Revisions at `demand`: while they stand nothing is edited. Dropped when an edit reaches the disk or a
   * cycle ends with nothing unsaved. `isSheetKept`: the last word on the schema file; contracts stay only
   * beside a kept one.
   */
  demanded: DemandedSave | null;
  /**
   * A write found the schema gone or a foreign file in place of the sheet: the sheet is owed until a write of it
   * passes, and a repeat without edits of it only adds what the disk lacks.
   */
  isSheetOwed: boolean;
  /**
   * A write found a foreign or newer file in place of the contracts: they stay unsaved until a write of them passes,
   * and go as unedited ones while they have no edits, also beside a kept schema file.
   */
  isContractsRefused: boolean;
  /**
   * The disk holds a write of this window whose part has changed since: repeats of the part are ordinary writes until
   * one passes with no change during it.
   */
  hasLaggingSchema: boolean;
  hasLaggingContracts: boolean;
  /**
   * The part is owed, demanded, refused, lost, held or brought back, and no write has said since that it is on disk.
   * Read by `windowOnlyPart` alone, no write depends on it.
   */
  isSheetOnlyHere: boolean;
  isContractsOnlyHere: boolean;
  isWritingContracts: boolean;
  /** The revision of the contracts that had nothing unsaved when the record of the schema came back. */
  untouchedRevision: number | null;
  /** `holdContracts`, until a write of the contracts passes. */
  isHeld: boolean;
  /** The last write of the schema asked for the contracts to go beside it (`markContractsUnsaved`). */
  hasBroughtContracts: boolean;
  inFlight: Promise<boolean> | null;
}

/** Captured before the write starts. */
export interface SchemaWrite {
  snapshot: SchemaFile;
  epoch: number;
  revision: number;
  mark: ReadonlySet<number> | undefined;
  /** Nothing is edited since `demand`. */
  shouldWriteOnlyMissing: boolean;
  /** The write only adds what the disk lacks. */
  isAddOnly: boolean;
}

export interface SchemaWriteOptions {
  /** This cycle has just found the schema gone. */
  isLossFound: boolean;
}

export interface RefusedSchemaWrite {
  error: unknown;
  state: PersistableState;
}

/** Captured before the write starts. */
export interface ContractsWrite {
  doc: ContractsFile;
  revision: number;
  epoch: number;
  mark: ReadonlySet<number> | undefined;
  /** Nothing is edited since `demand`. */
  isUneditedSinceDemand: boolean;
  /** Also the schema file was left as it lay: a file of this schema stays as it is. */
  shouldKeep: boolean;
  /** The contracts have no edits of their own. */
  isUntouched: boolean;
}

export interface WriteCycle {
  afterWrite: (ok: boolean) => void;
  isContractsOnly: boolean | undefined;
  failures: Error[];
  // The schema was written (or tried) in this cycle; its refusal was that of a schema that is gone
  hasTriedSchema: boolean;
  isSchemaGone: boolean;
}
