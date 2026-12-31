import type { DOC_PART } from '@/common/constants/model/doc-part';
import type { DocPart } from './doc-part';
import type { HistoryPatch } from './history-patches';

/**
 * What decides whether a change may join the previous history entry: the entries merge only when
 * their keys are equal. An `isGesture` change (one drag) merges whatever the pause and survives
 * `markSaved`; any other change merges only within the merge window.
 */
export interface MergePolicy {
  key: string;
  isGesture: boolean;
}

export interface ChangePatches {
  undo: HistoryPatch[];
  redo: HistoryPatch[];
}

/**
 * The patches of one history entry by part; a schema step has only `schema`. A part is present only when
 * the entry changes it: that is what the stamps, `isDirtyPart` and `steps` read.
 */
export interface PartPatches {
  schema?: ChangePatches;
  contracts?: ChangePatches;
}

/**
 * `reversal` is the reversal of an edge with records in the contracts. The contracts view undoes only
 * the steps of the edges it shows, so neither a schema step nor a reversal counts as its own.
 */
export type HistoryScope = SchemaHistoryScope | ContractsHistoryScope | ReversalHistoryScope;

export interface SchemaHistoryScope {
  kind: typeof DOC_PART.schema;
}

export interface ContractsHistoryScope {
  kind: typeof DOC_PART.contracts;
  edges: readonly string[];
}

export interface ReversalHistoryScope {
  kind: typeof DOC_PART.reversal;
  edges: readonly string[];
}

export interface HistoryOptions {
  /** Maximum number of undoable entries; the oldest is dropped first. */
  limit: number;
  /** Changes with equal merge keys closer than this (ms) share one entry. */
  mergeWindow: number;
}

/**
 * Undo/redo stacks plus the "is the part saved" question for each part. It knows nothing about the
 * documents: `record` takes the patches of a change that was already applied, `undo` and `redo` hand
 * back the entry whose patches the caller has to apply.
 */
export interface History {
  /** A new change: merges into the last entry when the policy allows, otherwise cuts off redo. */
  record(change: HistoryChange): void;
  /** The last entry (apply `.undo` of each part), or null when there is nothing to undo. Closes merging. */
  undo(): PartPatches | null;
  /** The last undone entry (apply `.redo` of each part), or null when there is nothing to redo. */
  redo(): PartPatches | null;
  peekUndo(): HistoryScope | null;
  peekRedo(): HistoryScope | null;
  /**
   * A drag gesture's entry stays open: an autosave in the middle of a drag must not split it. Other
   * entries stop merging only when they touch `part`.
   */
  markSaved(part: DocPart): void;
  /** The reversal steps applied now: what a write that starts now puts on disk (with `markLinkedWritten`). */
  linkedMark(): ReadonlySet<number>;
  /**
   * The file of `part` holds the reversal steps of `mark`, but the part was not marked saved: it changed
   * during the write, or only the record of the file failed (`hasRecordFailed`).
   * See docs/code/core-types.md.
   */
  markLinkedWritten(part: DocPart, mark: ReadonlySet<number>, hasRecordFailed?: boolean): void;
  /** Forgets all entries; the current state of both parts is the saved one. */
  reset(): void;
  /** The current stamp of the part: unequal reads mean the part changed in between (an undo returns an older one). */
  revision(part: DocPart): number;
  isDirtyPart(part: DocPart): boolean;
  /** A revision of some part differs from the saved one; the unrecorded mark of a part is not counted. */
  hasUnsavedEdit(): boolean;
  /** Entries (undo + redo) that touch the part. */
  steps(part: DocPart): number;
  /**
   * A reversal step lies between the saved and the current state of the part, so the writer writes the
   * contracts first. Undoing back to the saved state clears it.
   */
  hasLinkedStep(part: DocPart): boolean;
  /**
   * The saved states of the two parts lie on different sides of some reversal step, in either
   * direction: one half of the step (or of its undo) is on disk and the other is not.
   */
  hasHalfSavedLink(): boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly isDirty: boolean;
}

export type PartStamps = Record<DocPart, number>;

/**
 * A history entry moves the parts it touches between two states. Every state of a part has a unique
 * stamp (a counter, never reused), so "is the current state the saved one" is a stamp comparison.
 */
export interface HistoryEntry {
  /** Never reused: tells the linked entries apart in the sets of the applied ones. */
  id: number;
  patches: PartPatches;
  before: Partial<PartStamps>;
  after: Partial<PartStamps>;
  scope: HistoryScope;
  mergeKey: string | null;
  /** A drag gesture's entry: it stays open across `markSaved` and ignores the merge window. */
  isGesture: boolean;
  time: number;
}

export interface HistoryChange {
  patches: PartPatches;
  merge: MergePolicy | null;
  time: number;
  scope: HistoryScope;
}

export interface StampedHistoryChange extends HistoryChange {
  after: Partial<PartStamps>;
}

export interface LinkedWrite {
  part: DocPart;
  mark: ReadonlySet<number>;
  isRecordFailed: boolean | undefined;
}

export interface HistoryState extends HistoryOptions {
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  stampCounter: number;
  entryCounter: number;
  current: PartStamps;
  // Stamps are never reused, so a saved state that was evicted by the limit or cut off by a new
  // change can never equal `current` again: the part stays dirty until the next markSaved.
  saved: PartStamps;
  // The entry the next change may merge into; cleared by undo (and so redo needs no reset), reset
  // and markSaved of a part it touches (markSaved keeps a drag gesture's entry)
  mergeTarget: HistoryEntry | null;
  // The linked (reversal) entries that are applied now, and the ones that were applied when each part was
  // last saved. An entry is identified, not located: a position in the stacks would be lost with an entry the
  // limit evicted or a new change cut off, and the disk still holds what it did.
  applied: Set<number>;
  savedApplied: Record<DocPart, Set<number>>;
  // The file of the part is on disk but its record is not (`markLinkedWritten` with `hasRecordFailed`): the part stays
  // dirty until `markSaved`, whatever an undo or redo does to the position
  unrecorded: Record<DocPart, boolean>;
}
