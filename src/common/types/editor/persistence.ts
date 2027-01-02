import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { WindowOnlyPart } from './window-only-part';
import type { PersistableStore } from './persistable-store';
import type { PersistenceStatus } from './persistence-status';
import type { SaveFailure } from './persistence-writer';

/** `error` is that of the last failed write, also kept in `lastError`. */
export type CloseResult = PersistenceCloseDone | PersistenceCloseFailed;

export interface PersistenceCloseDone {
  ok: true;
}

export interface PersistenceCloseFailed {
  ok: false;
  error: Error;
}

export interface PersistenceOptions {
  store: PersistableStore;
  /**
   * Write one part, never two at once. A cycle writes the schema first, except with `hasUnsavedLink`.
   * `shouldWriteOnlyMissing` (only when true): write only what of the schema the disk lacks.
   * See docs/code/core-types.md.
   */
  saveSchema: (schema: SchemaFile, shouldWriteOnlyMissing?: true) => Promise<unknown>;
  /**
   * Asked by every `save()`: was the schema removed from the project outside? If true with nothing
   * edited, it is saved all the same, and until an edit the saves only add what the disk lacks.
   */
  isGone?: () => boolean;
  /**
   * May reject with `isSchemaWritten` / `hasWrittenContracts` on the error: the file is on disk, only the
   * stamp failed. `isUntouched`: no own edits. `shouldKeep`: leave the file of this schema as it is.
   * The signs of a write: docs/code/core-types.md.
   */
  saveContracts: (doc: ContractsFile, isUntouched?: true, shouldKeep?: true) => Promise<unknown>;
  /** Read at the moment of every decision, not once. */
  isAutosaveOn: () => boolean;
}

export interface Persistence {
  readonly status: PersistenceStatus;
  /**
   * The error of the last failed write; null after a successful write or when nothing is unsaved. A write of the
   * contracts alone keeps it while a refused sheet is unsaved.
   */
  readonly lastError: Error | null;
  /** `lastError` speaks of the contracts alone, not of the sheet (`PartsWriter.hasRefusedContracts`). */
  readonly hasRefusedContracts: boolean;
  /** The error to show and whether it is of the contracts alone (`PartsWriter.failure`). */
  readonly failure: SaveFailure | null;
  /** What is nowhere but in this window (`PartsWriter.windowOnlyPart`). */
  readonly windowOnlyPart: WindowOnlyPart | null;
  /**
   * Writes the unsaved changes now (also when autosave is off) and resolves when no write is left
   * to do. Never rejects: read `status` / `lastError` for the result. Nothing unsaved: no write.
   */
  save(): Promise<void>;
  /**
   * Resolves when the pending, running and repeated writes are done. Starts a write only while
   * autosave is on; with autosave off it waits for a running write and the caller checks
   * `hasUnsavedChanges()`. Never rejects.
   */
  flush(): Promise<void>;
  /**
   * The saving under way: the running write with every cycle and repeat it still leads to. Null when no write
   * runs; else resolves when all of it has ended. Starts no write of its own. Never rejects.
   */
  underWay(): Promise<void> | null;
  /** Calls `listener` each time the saving under way has ended. Returns the unsubscribe function. */
  onSaveEnd(listener: () => void): () => void;
  /**
   * No new saving starts until the returned function is called: not by the timer, `save`, `flush` or
   * `close`. The saving under way goes on to its end, but a repeat asked for by the timer is dropped.
   */
  hold(): () => void;
  /**
   * What a caller does before it drops the schema: `flush()`, then `save()` when something is still unsaved
   * (autosave off, or the write failed). Resolves to true when nothing is left unsaved. Never rejects.
   */
  saveAll(): Promise<boolean>;
  /** Some part is unsaved or a write is running over an unsaved state. */
  hasUnsavedChanges(): boolean;
  /** There are no unsaved changes of the contracts and no write of them is running. */
  hasSettledContracts(): boolean;
  /**
   * Writes the loaded contracts at once beside a schema record that another action brought back; neither
   * autosave off nor `hold` stops it. False: still not written, or the schema waits for a write.
   * Never rejects. See docs/code/core-types.md.
   */
  bringContracts(): Promise<boolean>;
  /** Calls `listener` after every change of `status` or `lastError`. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Drops the store subscription, the timer and the listeners. A running write is not cancelled. */
  dispose(): void;
  /**
   * The final flush of a session that goes away: no write starts from the timer any more, and with
   * autosave on the schema is written until clean or a write fails. Idempotent, never rejects.
   * See docs/code/core-types.md.
   */
  close(): Promise<CloseResult>;
}
