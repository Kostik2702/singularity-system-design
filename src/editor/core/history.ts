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

export interface HistoryOptions {
  /** Maximum number of undoable entries; the oldest is dropped first. */
  limit: number;
  /** Changes with equal merge keys closer than this (ms) share one entry. */
  mergeWindow: number;
}

/**
 * Undo/redo stacks plus the "is the document saved" question. It knows nothing about the schema:
 * `record` takes the patches of a change that was already applied, `undo` and `redo` hand back the
 * patches the caller has to apply.
 */
export interface History {
  /** A new change: merges into the last entry when the policy allows, otherwise cuts off redo. */
  record(patches: ChangePatches, merge: MergePolicy | null, time: number): void;
  /** The patches that undo the last entry, or null when there is nothing to undo. Closes merging. */
  undo(): HistoryPatch[] | null;
  /** The patches that redo the last undone entry, or null when there is nothing to redo. */
  redo(): HistoryPatch[] | null;
  /**
   * The current state becomes the saved one. A drag gesture's entry stays open: an autosave in the
   * middle of a drag must not split it.
   */
  markSaved(): void;
  /** Forgets all entries; the current state is the saved one. */
  reset(): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly isDirty: boolean;
}

/**
 * A history entry moves the document between two states. Every state of the document has a unique
 * stamp (a counter, never reused), so "is the current state the saved one" is a stamp comparison.
 */
interface Entry extends ChangePatches {
  before: number;
  after: number;
  mergeKey: string | null;
  /** A drag gesture's entry: it stays open across `markSaved` and ignores the merge window. */
  gesture: boolean;
  time: number;
}

export function createHistory({ limit, mergeWindow }: HistoryOptions): History {
  let undoStack: Entry[] = [];
  let redoStack: Entry[] = [];
  let stampCounter = 0;
  let current = 0;
  // Stamps are never reused, so a saved state that was evicted by the limit or cut off by a new
  // change can never equal `current` again: isDirty stays true until the next markSaved.
  let saved = 0;
  // the entry the next change may merge into; cleared by undo (and so redo needs no reset), reset
  // and markSaved (markSaved keeps a drag gesture's entry)
  let mergeTarget: Entry | null = null;

  const nextStamp = () => ++stampCounter;

  return {
    record({ undo, redo }, merge, time) {
      const target = mergeTarget;
      const after = nextStamp();
      if (
        target !== null &&
        merge !== null &&
        target.mergeKey === merge.key &&
        (merge.gesture || time - target.time <= mergeWindow)
      ) {
        // the inverse of the later change runs first
        target.undo = [...undo, ...target.undo];
        target.redo = [...target.redo, ...redo];
        target.after = after;
        target.time = time;
      } else {
        // a new change cuts off the redo branch
        redoStack = [];
        const entry: Entry = {
          undo,
          redo,
          before: current,
          after,
          mergeKey: merge === null ? null : merge.key,
          gesture: merge !== null && merge.gesture,
          time,
        };
        undoStack.push(entry);
        if (undoStack.length > limit) {
          undoStack.shift();
        }
        mergeTarget = entry;
      }
      current = after;
    },

    undo() {
      const entry = undoStack.pop();
      if (entry === undefined) return null;
      redoStack.push(entry);
      current = entry.before;
      mergeTarget = null;
      return entry.undo;
    },

    redo() {
      const entry = redoStack.pop();
      if (entry === undefined) return null;
      undoStack.push(entry);
      current = entry.after;
      return entry.redo;
    },

    markSaved() {
      saved = current;
      if (mergeTarget !== null && !mergeTarget.gesture) mergeTarget = null;
    },

    reset() {
      undoStack = [];
      redoStack = [];
      mergeTarget = null;
      current = nextStamp();
      saved = current;
    },

    get canUndo() {
      return undoStack.length > 0;
    },
    get canRedo() {
      return redoStack.length > 0;
    },
    get isDirty() {
      return current !== saved;
    },
  };
}
