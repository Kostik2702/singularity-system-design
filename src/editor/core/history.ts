import type { DocPart } from '../../common/types/editor/doc-part';
import type {
  HistoryScope,
  HistoryOptions,
  History,
  HistoryEntry,
  PartStamps,
  PartPatches,
} from '../../common/types/editor/history';

const PARTS: readonly DocPart[] = ['schema', 'contracts'];

function mergeScope(a: HistoryScope, b: HistoryScope): HistoryScope {
  if (a.kind !== 'contracts' || b.kind !== 'contracts') {
    return a.kind === 'schema' ? a : b;
  }

  return { kind: 'contracts', edges: [...new Set([...a.edges, ...b.edges])] };
}

export function createHistory({ limit, mergeWindow }: HistoryOptions): History {
  let undoStack: HistoryEntry[] = [];
  let redoStack: HistoryEntry[] = [];
  let stampCounter = 0;
  const current: PartStamps = { schema: 0, contracts: 0 };
  // Stamps are never reused, so a saved state that was evicted by the limit or cut off by a new
  // change can never equal `current` again: the part stays dirty until the next markSaved.
  const saved: PartStamps = { schema: 0, contracts: 0 };
  // the entry the next change may merge into; cleared by undo (and so redo needs no reset), reset
  // and markSaved of a part it touches (markSaved keeps a drag gesture's entry)
  let mergeTarget: HistoryEntry | null = null;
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
      const after: Partial<PartStamps> = {};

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
        const before: Partial<PartStamps> = {};
        const own: PartPatches = {};

        for (const part of parts) {
          before[part] = current[part];
          // a copy: a merge rewrites the lists of the entry, never the caller's object
          own[part] = { undo: patches[part]!.undo, redo: patches[part]!.redo };
        }

        const entry: HistoryEntry = {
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
