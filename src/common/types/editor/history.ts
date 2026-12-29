import type { DOC_PART } from '@/common/constants/model/doc-part';
import type { DocPart } from './doc-part';
import type { HistoryPatch } from './history-patches';

/**
 * What decides whether a change may join the previous history entry: the entries merge only when
 * their keys are equal. A `gesture` change (one drag) merges whatever the pause and survives
 * `markSaved`; any other change merges only within the merge window.
 */
export interface MergePolicy {
  key: string;
  gesture: boolean;
}

/** The patches that undo and redo one change (or a run of merged changes). */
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
 * What a step touches: the schema (any schema command), the contracts of these edges, or both at once — the
 * reversal of an edge with records in the contracts, the linked step. The contracts view undoes only the steps
 * whose edges it shows (FR-84), so a schema step never looks like its own, and a reversal is never its own (Q3).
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
  record(patches: PartPatches, merge: MergePolicy | null, time: number, scope: HistoryScope): void;
  /** The last entry (apply `.undo` of each part), or null when there is nothing to undo. Closes merging. */
  undo(): PartPatches | null;
  /** The last undone entry (apply `.redo` of each part), or null when there is nothing to redo. */
  redo(): PartPatches | null;
  /** The scope of the entry `undo` would take. */
  peekUndo(): HistoryScope | null;
  /** The scope of the entry `redo` would take. */
  peekRedo(): HistoryScope | null;
  /**
   * The current state of the part becomes its saved one. A drag gesture's entry stays open: an autosave
   * in the middle of a drag must not split it. The other entries stop merging only when they touch `part`.
   */
  markSaved(part: DocPart): void;
  /** The reversal steps applied now: what a write that starts now puts on disk (with `markLinkedWritten`). */
  linkedMark(): ReadonlySet<number>;
  /**
   * The disk of the part holds the reversal steps of `mark` although the part was not marked saved (it changed during the
   * write, or the write failed after the file was written): the linked positions move. With `written` (the stamp of the
   * state whose file is on disk, the write failed only after it) the saved position moves to that state too, so that
   * an undo to the older state makes the part dirty and the next save writes it back; the part stays dirty until
   * `markSaved` (the stamp in `project.json` is repeated). Without it the dirty positions do not move.
   */
  markLinkedWritten(part: DocPart, mark: ReadonlySet<number>, recordFailed?: boolean): void;
  /** Forgets all entries; the current state of both parts is the saved one. */
  reset(): void;
  /** The current stamp of the part: unequal reads mean the part changed in between (an undo returns an older one). */
  rev(part: DocPart): number;
  isDirtyPart(part: DocPart): boolean;
  /** Entries (undo + redo) that touch the part. */
  steps(part: DocPart): number;
  /**
   * A reversal step lies between the saved state of the part and its current one (3.2.5 п. 5): the writer writes
   * the contracts first then. Read from the positions: undoing the step back to the saved state clears it.
   */
  linkedSince(part: DocPart): boolean;
  /**
   * The saved states of the contracts and of the schema lie on different sides of some reversal step, in either
   * direction (С-27): one part of the step (or of its undo) is on disk and the other is not.
   */
  linkedHalfSaved(): boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Any part. */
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
  gesture: boolean;
  time: number;
}

/** One call of `History.record`: the patches of a change that was already applied, and what it was. */
export interface HistoryChange {
  patches: PartPatches;
  merge: MergePolicy | null;
  time: number;
  scope: HistoryScope;
}

/** A change with the stamps of the states it puts its parts in. */
export interface StampedHistoryChange extends HistoryChange {
  after: Partial<PartStamps>;
}

/** One call of `markLinkedWritten`: the part, the mark the write took and whether only its record failed. */
export interface LinkedWrite {
  part: DocPart;
  mark: ReadonlySet<number>;
  isRecordFailed: boolean | undefined;
}

/** Everything a history remembers between the calls. */
export interface HistoryState extends HistoryOptions {
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  stampCounter: number;
  entryCounter: number;
  current: PartStamps;
  // Stamps are never reused, so a saved state that was evicted by the limit or cut off by a new
  // change can never equal `current` again: the part stays dirty until the next markSaved.
  saved: PartStamps;
  // the entry the next change may merge into; cleared by undo (and so redo needs no reset), reset
  // and markSaved of a part it touches (markSaved keeps a drag gesture's entry)
  mergeTarget: HistoryEntry | null;
  // The linked (reversal) entries that are applied now, and the ones that were applied when each part was
  // last saved. An entry is identified, not located: a position in the stacks would be lost with an entry the
  // limit evicted or a new change cut off, and the disk still holds what it did.
  applied: Set<number>;
  savedApplied: Record<DocPart, Set<number>>;
  // the file of the part is on disk but its record is not (`markLinkedWritten` with `recordFailed`): the part stays
  // dirty until `markSaved`, whatever an undo or redo does to the position
  unrecorded: Record<DocPart, boolean>;
}
