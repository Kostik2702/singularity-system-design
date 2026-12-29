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

/** The two parts of the saved document: the schema file and the contracts file. */
export type DocPart = 'schema' | 'contracts';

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
export type HistoryScope =
  | { kind: 'schema' }
  | { kind: 'contracts'; edges: readonly string[] }
  | { kind: 'reversal'; edges: readonly string[] };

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

const PARTS: readonly DocPart[] = ['schema', 'contracts'];

type Stamps = Record<DocPart, number>;

/**
 * A history entry moves the parts it touches between two states. Every state of a part has a unique
 * stamp (a counter, never reused), so "is the current state the saved one" is a stamp comparison.
 */
interface Entry {
  /** Never reused: tells the linked entries apart in the sets of the applied ones. */
  id: number;
  patches: PartPatches;
  before: Partial<Stamps>;
  after: Partial<Stamps>;
  scope: HistoryScope;
  mergeKey: string | null;
  /** A drag gesture's entry: it stays open across `markSaved` and ignores the merge window. */
  gesture: boolean;
  time: number;
}

function mergeScope(a: HistoryScope, b: HistoryScope): HistoryScope {
  if (a.kind !== 'contracts' || b.kind !== 'contracts') {
    return a.kind === 'schema' ? a : b;
  }

  return { kind: 'contracts', edges: [...new Set([...a.edges, ...b.edges])] };
}

export function createHistory({ limit, mergeWindow }: HistoryOptions): History {
  let undoStack: Entry[] = [];
  let redoStack: Entry[] = [];
  let stampCounter = 0;
  const current: Stamps = { schema: 0, contracts: 0 };
  // Stamps are never reused, so a saved state that was evicted by the limit or cut off by a new
  // change can never equal `current` again: the part stays dirty until the next markSaved.
  const saved: Stamps = { schema: 0, contracts: 0 };
  // the entry the next change may merge into; cleared by undo (and so redo needs no reset), reset
  // and markSaved of a part it touches (markSaved keeps a drag gesture's entry)
  let mergeTarget: Entry | null = null;
  let entryCounter = 0;
  // The linked (reversal) entries that are applied now, and the ones that were applied when each part was
  // last saved. An entry is identified, not located: a position in the stacks would be lost with an entry the
  // limit evicted or a new change cut off, and the disk still holds what it did.
  const applied = new Set<number>();
  const savedApplied: Record<DocPart, Set<number>> = { schema: new Set(), contracts: new Set() };
  // the file of the part is on disk but its record is not (`markLinkedWritten` with `recordFailed`): the part stays
  // dirty until `markSaved`, whatever an undo or redo does to the position
  const unrecorded: Record<DocPart, boolean> = { schema: false, contracts: false };

  const nextStamp = () => ++stampCounter;
  const touched = (patches: PartPatches) => PARTS.filter((part) => patches[part] !== undefined);

  return {
    record(patches, merge, time, scope) {
      const target = mergeTarget;
      const parts = touched(patches);
      const after: Partial<Stamps> = {};

      for (const part of parts) {
        after[part] = nextStamp();
      }

      if (
        target !== null &&
        merge !== null &&
        target.mergeKey === merge.key &&
        (merge.gesture || time - target.time <= mergeWindow)
      ) {
        for (const part of parts) {
          const added = patches[part]!;
          const old = target.patches[part];

          if (old === undefined) {
            // first touched by the merge: the part was in the state it is now before this change
            target.patches[part] = { undo: added.undo, redo: added.redo };
            target.before[part] = current[part];
          } else {
            // the inverse of the later change runs first
            old.undo = [...added.undo, ...old.undo];
            old.redo = [...old.redo, ...added.redo];
          }

          target.after[part] = after[part];
        }

        target.scope = mergeScope(target.scope, scope);
        target.time = time;
      } else {
        // a new change cuts off the redo branch
        redoStack = [];
        const before: Partial<Stamps> = {};
        const own: PartPatches = {};

        for (const part of parts) {
          before[part] = current[part];
          // a copy: a merge rewrites the lists of the entry, never the caller's object
          own[part] = { undo: patches[part]!.undo, redo: patches[part]!.redo };
        }

        const entry: Entry = {
          id: ++entryCounter,
          patches: own,
          before,
          after,
          scope,
          mergeKey: merge === null ? null : merge.key,
          gesture: merge !== null && merge.gesture,
          time,
        };

        undoStack.push(entry);

        if (scope.kind === 'reversal') {
          applied.add(entry.id);
        }

        if (undoStack.length > limit) {
          undoStack.shift();
        }

        mergeTarget = entry;
      }

      for (const part of parts) {
        current[part] = after[part]!;
      }
    },

    undo() {
      const entry = undoStack.pop();

      if (entry === undefined) {
        return null;
      }

      redoStack.push(entry);
      applied.delete(entry.id);

      for (const part of touched(entry.patches)) {
        current[part] = entry.before[part]!;
      }

      mergeTarget = null;

      return entry.patches;
    },

    redo() {
      const entry = redoStack.pop();

      if (entry === undefined) {
        return null;
      }

      undoStack.push(entry);

      if (entry.scope.kind === 'reversal') {
        applied.add(entry.id);
      }

      for (const part of touched(entry.patches)) {
        current[part] = entry.after[part]!;
      }

      return entry.patches;
    },

    peekUndo: () => undoStack.at(-1)?.scope ?? null,
    peekRedo: () => redoStack.at(-1)?.scope ?? null,

    markSaved(part) {
      saved[part] = current[part];
      savedApplied[part] = new Set(applied);
      unrecorded[part] = false;

      if (mergeTarget !== null && !mergeTarget.gesture && mergeTarget.patches[part] !== undefined) {
        mergeTarget = null;
      }
    },

    linkedMark: () => new Set(applied),
    markLinkedWritten(part, mark, recordFailed) {
      savedApplied[part] = new Set(mark);

      if (recordFailed === true) {
        unrecorded[part] = true;
      }
    },

    reset() {
      undoStack = [];
      redoStack = [];
      mergeTarget = null;
      applied.clear();

      for (const part of PARTS) {
        current[part] = nextStamp();
        saved[part] = current[part];
        savedApplied[part] = new Set();
        unrecorded[part] = false;
      }
    },

    rev: (part) => current[part],
    isDirtyPart: (part) => current[part] !== saved[part] || unrecorded[part],
    steps: (part) =>
      undoStack.filter((e) => e.patches[part] !== undefined).length +
      redoStack.filter((e) => e.patches[part] !== undefined).length,

    linkedSince: (part) =>
      [...applied, ...savedApplied[part]].some(
        (id) => applied.has(id) !== savedApplied[part].has(id),
      ),
    linkedHalfSaved: () =>
      [...savedApplied.contracts, ...savedApplied.schema].some(
        (id) => savedApplied.contracts.has(id) !== savedApplied.schema.has(id),
      ),

    get canUndo() {
      return undoStack.length > 0;
    },
    get canRedo() {
      return redoStack.length > 0;
    },
    get isDirty() {
      return PARTS.some((part) => current[part] !== saved[part] || unrecorded[part]);
    },
  };
}
