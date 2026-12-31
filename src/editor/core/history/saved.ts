import type { DocPart } from '@/common/types/editor/doc-part';
import type { HistoryEntry, HistoryState, LinkedWrite } from '@/common/types/editor/history';
import { nextStamp, PARTS } from './stamps';

export function markSaved(state: HistoryState, part: DocPart): void {
  state.saved[part] = state.current[part];
  state.savedApplied[part] = new Set(state.applied);
  state.unrecorded[part] = false;
  const target = state.mergeTarget;

  if (target !== null && !target.isGesture && target.patches[part] !== undefined) {
    state.mergeTarget = null;
  }
}

export function markLinkedWritten(
  state: HistoryState,
  { part, mark, isRecordFailed }: LinkedWrite,
): void {
  state.savedApplied[part] = new Set(mark);

  if (isRecordFailed === true) {
    state.unrecorded[part] = true;
  }
}

export function resetHistory(state: HistoryState): void {
  state.undoStack = [];
  state.redoStack = [];
  state.mergeTarget = null;
  state.applied.clear();

  for (const part of PARTS) {
    state.current[part] = nextStamp(state);
    state.saved[part] = state.current[part];
    state.savedApplied[part] = new Set();
    state.unrecorded[part] = false;
  }
}

export function isDirtyPart(state: HistoryState, part: DocPart): boolean {
  return state.current[part] !== state.saved[part] || state.unrecorded[part];
}

export function hasUnsavedEdit(state: HistoryState): boolean {
  return PARTS.some((part) => state.current[part] !== state.saved[part]);
}

function hasPartPatches(entry: HistoryEntry, part: DocPart): boolean {
  return entry.patches[part] !== undefined;
}

/** Counts both the undo and the redo entries. */
export function countSteps(state: HistoryState, part: DocPart): number {
  const undoable = state.undoStack.filter((entry) => hasPartPatches(entry, part));
  const redoable = state.redoStack.filter((entry) => hasPartPatches(entry, part));

  return undoable.length + redoable.length;
}

export function hasDifferentSteps(
  first: ReadonlySet<number>,
  second: ReadonlySet<number>,
): boolean {
  return [...first, ...second].some((id) => first.has(id) !== second.has(id));
}
